# Lineup permissions release (migrations 094 + 095)

Branch `fix/lineup-permissions-094`. Database-enforced lineup locks and view-only access, an
atomic tournament swap, and the app changes needed to work with them. Follows
[`DEPLOYMENT_RUNBOOK.md`](DEPLOYMENT_RUNBOOK.md).

| Migration | Status |
|---|---|
| `093` only the team owner can write `team_members` | **Live in production** since 2026-12-07 (applied and verified; preflight: 18 memberships, 12 accepted, 6 pending, none flagged) |
| `094` locks and view-only enforced by the database | Not applied |
| `095` atomic tournament placeholder swap | Not applied |

Production does **not** have the `supabase_migrations.schema_migrations` table: migrations are
applied as SQL and nothing is recorded there (runbook §4 "Migration process"). Don't add history
rows when applying or rolling back.

## What changes

### Migration 094: locks and view-only enforced by the database

| Role | `games` | `lineup_slots` | `seasons` |
|---|---|---|---|
| **Owner** (team creator, or accepted member with role `owner` issued by the creator) | Everything, incl. lock/unlock and delete | Everything, locked or not | Delete (and everything else, as before) |
| **Editor** (accepted member, not view-only) | Create and edit (status, score, notes, Home/Away, innings…), including on locked games. **Cannot** lock/unlock, mark a game as a placeholder, or delete, except **unlocked** tournament **placeholder** games | Full edits while unlocked. On a **locked** game only `pitch_count` may change | **Cannot delete** (other season edits unchanged; see follow-ups) |
| **View-only** | No writes | No writes (pitch counts included) | Cannot delete |
| Outsider / anonymous | No access (unchanged) | No access (unchanged) | No access (unchanged) |

- Memberships count only if issued by the team's creator (`owner_user_id = teams.user_id`).
- `BEFORE` triggers (`enforce_game_access`, `trg_lineup_slots_enforce_access`,
  `enforce_season_access`) raise SQLSTATE `42501` with a plain message, so refusals always reach
  the app as errors, never a silent "0 rows updated". Existing RLS policies are unchanged.
- The pitch-count exception compares the whole row minus `pitch_count`/`updated_at`, so columns
  added later are protected automatically.
- Service-role / maintenance connections (no `auth.uid()`) are unaffected.
- **Season deletion is owner-only.** Deleting a season removes every game and lineup in it, so
  editors and view-only coaches are refused (before 094 any accepted member could).

#### Rows keep their original parent
For every signed-in user (owners included), `games.season_id`, `seasons.team_id` and
`lineup_slots.game_id` can't be changed, and only the owner can change `games.is_placeholder`.
All rules are therefore evaluated against the row's original team. Without this a coach could
(found in the dress-rehearsal review, all now refused and tested):
- **A** mark a locked game as a placeholder, then delete it as an editor;
- **B** move a locked game into a season of a team they own, then delete or rewrite it;
- **C** move a whole season (editor **or view-only**) into a team they own, then delete it;
- move lineup rows out of, or into, a locked game or another team's game.

No screen, import, sync or API route changes these fields (placeholders are only ever inserted).
Service-role maintenance can still change them.

#### Cascades (deleting a team or season)
Deleting a team or season removes its games and lineups through `ON DELETE CASCADE`, including
**locked** games. The game/lineup triggers allow a row through only when **all** of these hold:

1. it is a cascade (`pg_trigger_depth() > 1`, measured: 1 for a direct statement, 2 in a cascade),
2. it is a `DELETE` (or the `ON DELETE SET NULL` of `games.tournament_id` changing nothing else), and
3. the parent row is **already gone** in this statement (the season/team no longer exists).

Why this can't be used to bypass the rules:
- The parent delete is itself authorised: a team only by its creator (RLS), a season only by an
  owner (`enforce_season_access`). If that is refused, nothing cascades.
- `seasons.team_id`, `games.season_id`, `lineup_slots.game_id` are `NOT NULL` and non-deferrable,
  so a child row can't exist while its parent is missing outside a cascade.
- A direct `DELETE`/`UPDATE` by a coach is depth 1, so it gets the full checks. No
  `SECURITY DEFINER` function writes these tables.
- Tested: `tests/rls/l3-cascades-and-swap.test.ts` (direct deletes still refused, editor/viewer/
  forged-membership season deletes refused, owner/co-owner/creator deletes cascade fully).

Deleting a **player** still runs the full lineup checks: an editor can't remove a player who sits
in a locked lineup (the owner can), and a view-only coach can't. Deleting a **tournament** sets
`games.tournament_id` to null and changes nothing else.

#### Internal functions are not callable
`team_access_role`, `season_team_id` and the three trigger functions have `EXECUTE` revoked from
`PUBLIC`, `anon`, `authenticated` and `service_role` (Supabase grants new functions to all of them
by default). The app never calls them. Triggers still run them, as the table owner.

### Migration 095: atomic tournament swap
`swap_tournament_placeholder(placeholder, real_game, notes)` (`SECURITY INVOKER`, so RLS and the
094 rules apply as the coach) does the whole swap in one transaction: tournament context and merged
notes onto the real game, its auto-created lineup replaced by the placeholder's lineup (the rows
are deleted from the placeholder and re-created on the real game with the same ids, because a
lineup row can't change game), pitcher plans and extra pitchers moved, then the placeholder deleted. Any refusal or conflict (locked real
game, view-only coach, clashing pitcher plan) rolls everything back. Before, the route made five
separate writes and could lose the placeholder's lineup halfway through. Executable by
`authenticated` only. 095 does not depend on 094 and can stay if 094 is rolled back.

### App changes (no redesign)
- `src/lib/teamAccess.ts`: the coach's role as the database sees it (owner/editor/viewer), the
  capability helpers and plain-language error messages.
- **Games:** view-only coaches see a "View only" note instead of New game, Tournament, Import and
  GameChanger refresh. Game cards and the preview panel hide Delete unless allowed (owner, or editor
  on a placeholder), and viewers can't change scores. Score, edit and delete errors are shown and
  nothing is removed from screen unless the database removed it.
- **Schedule refresh / import:** "removed" games can only be selected by the owner (others see
  "only the team owner can remove games"). Every insert/update/delete is checked and failures are
  listed ("3 of 4 changes applied. Not applied: …") instead of reloading as if all succeeded.
- **Settings:** team/season delete show the error and keep the item when the delete fails or
  removes nothing (Settings only lists teams you created).
- **Roster:** player delete shows why it was refused (locked lineup / view-only) and keeps the
  player on screen.
- **Tournaments:** swap uses 095, with clear errors; add-slot, swap and delete-tournament are
  hidden from view-only coaches; errors are shown. Creating a tournament whose games are refused
  removes the empty tournament.
- **Lineup (desktop/mobile), in-game view:** view-only coaches can't change the box score; in-game
  Home/Away, score and End game revert and explain when refused.

## Release plan
Order matters: the new app calls 095, and 094 should only go live once the app handles its
refusals.

1. Backup/verify per runbook §2 (B1). Confirm PITR or a fresh backup.
2. **Dress rehearsal** of 094 + 095 on a restored copy of the latest backup (as for 093): apply
   with `SET LOCAL lock_timeout = '5s'`, run post-checks, the cascade/role smoke tests and the
   rollback, then re-apply. **Done 2026-12-08, all phases PASS** on the 2026-12-07 production
   backup (restore 75/75 tables; 093 applied first, as the backup predates it): 095 then 094 in
   release order; 85 role/bypass/cascade/swap tests at each stage (093 only, 095 only, 094 only,
   both); lock-timeout abort; both rollback orders return the exact earlier catalog; re-apply and
   double-apply identical; all public+auth data byte-identical afterwards. Each file was sent as
   one query, as the SQL Editor does; no migration-history table is needed.
   Restores of production backups need `verify_restore.sh` from `d065d46` (Auth v2.199.0 pin,
   branch `chore/restore-auth-version`, not yet on `main`).
3. Open and merge the PR (CI applies every migration from scratch and runs the local-DB suites).
4. **Apply 095** to production (SQL Editor, in `BEGIN … COMMIT` with a 5-second lock timeout).
   It only adds a function; the deployed app doesn't use it yet.
5. **Deploy the app** (Vercel deploys the merged `main`). It works with or without 094.
   **Do not apply 094 while the old app is live:** the old swap route moves lineup rows by
   changing `game_id` (refused by 094, error ignored) and then deletes the placeholder, which
   would delete the placeholder's lineup.
6. **Apply 094** to production the same way.
7. Verify with real accounts on a throwaway team/game:
   - owner: edits, locks, deletes a game, deletes a season containing a locked game, swaps a placeholder;
   - editor: sees 🔒 LOCKED, can't change positions, can record a pitch count, can't delete a season
     or a non-placeholder game, gets a message (not a vanished item) if they try;
   - view-only: no edit controls; nothing changes;
   - outsider: no access.
8. Re-run audit queries 1–2 (below); results should match the 093 preflight.

## Rollback
- **App:** Vercel Instant Rollback to the previous production deployment (runbook §3a). Safe
  with 094/095 in place, except that the old app's swap is non-atomic and its Settings/Roster
  screens hide failed deletes. Prefer rolling back 094 if only enforcement misbehaves.
- **094 only** (keeps 093 and 095). No migration-history line: production doesn't have the table.

```sql
BEGIN;
SET LOCAL lock_timeout = '5s';
DROP TRIGGER IF EXISTS enforce_season_access ON public.seasons;
DROP TRIGGER IF EXISTS trg_lineup_slots_enforce_access ON public.lineup_slots;
DROP TRIGGER IF EXISTS enforce_game_access ON public.games;
DROP FUNCTION IF EXISTS public.enforce_season_access();
DROP FUNCTION IF EXISTS public.enforce_lineup_access();
DROP FUNCTION IF EXISTS public.enforce_game_access();
DROP FUNCTION IF EXISTS public.team_access_role(uuid);
DROP FUNCTION IF EXISTS public.season_team_id(uuid);
COMMIT;
```
  If the lock timeout fires, nothing changed; retry when traffic is lower. Verified on local
  Supabase: after this, pre-094 behaviour returns, 093 protections remain, and 094 re-applies.
- **095:** leave in place (the deployed app needs it). Only after rolling the app back to a version
  that doesn't call it: `DROP FUNCTION IF EXISTS public.swap_tournament_placeholder(uuid, uuid, text);`
- **093** should not be rolled back (it re-opens the membership gaps).

## Read-only audit

```sql
BEGIN TRANSACTION READ ONLY;

-- 1. Memberships NOT issued by the team's creator
SELECT tm.id AS membership_id, tm.team_id, tm.role, tm.read_only,
       tm.accepted_at IS NOT NULL AS accepted, tm.owner_user_id = tm.user_id AS owner_set_to_self, tm.created_at
FROM public.team_members tm JOIN public.teams t ON t.id = tm.team_id
WHERE tm.owner_user_id IS DISTINCT FROM t.user_id
ORDER BY tm.created_at DESC;

-- 2. Members holding role 'owner' (the app only assigns 'coach')
SELECT tm.id AS membership_id, tm.team_id, tm.read_only, tm.accepted_at IS NOT NULL AS accepted, tm.created_at
FROM public.team_members tm WHERE tm.role = 'owner' ORDER BY tm.created_at DESC;

-- 3. Who the new rules affect
SELECT (SELECT count(*) FROM public.games WHERE locked) AS locked_games,
       (SELECT count(*) FROM public.team_members WHERE accepted_at IS NOT NULL AND read_only) AS view_only_members,
       (SELECT count(*) FROM public.team_members WHERE accepted_at IS NOT NULL AND NOT read_only) AS editor_members;

ROLLBACK;
```
Returns ids, flags and timestamps only (no names or emails).

## Follow-up work (not in this release)
- **View-only writes on other tables.** View-only coaches can still write `players` (roster),
  `seasons` (except delete), `pitcher_plans`, `game_extra_pitchers`, `player_eval_notes` and
  `tournaments`: their policies admit any accepted member. Some screens (Roster, Pitching, eval
  notes) still offer these edits to viewers. Extend the 094 approach (role check + `42501`) table
  by table, with tests and UI gating.
- **Account deletion fails for owners who have invited coaches** (pre-existing, not caused by
  094). `team_members.owner_user_id → auth.users` is `NO ACTION`, so deleting such an owner's
  account ("Database error deleting user") is refused. Fix with `ON DELETE CASCADE` on that key (or
  delete the owner's issued memberships first in `/api/account/delete`). Tracked as an `it.todo` in
  `tests/rls/l3-cascades-and-swap.test.ts`. The same error leaves test users behind in local
  RLS-suite cleanup.
- **Membership read exposure:** review whether members should see other teams' membership rows.
- Not changed, unused today: `DuplicateGameButton`, `GameNotes`, `GameStatusToggle`, `ShareButton`,
  `LineupWithNotes` (no screen renders them).

Other known limits: concurrent edits are last-write-wins per row; the database does not enforce one
player per position or the bench limit (the app does); browser Back/Forward can't be held (see #4).
