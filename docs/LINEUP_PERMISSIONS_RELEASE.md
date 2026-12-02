# Lineup permissions release (migrations 093 + 094)

Branch `fix/lineup-permissions`. Database-enforced lineup locks and view-only access, plus a
fix for two membership-escalation gaps found while building it. Follows
[`DEPLOYMENT_RUNBOOK.md`](DEPLOYMENT_RUNBOOK.md); nothing here has been applied to production.

## What changes

### Migration 093 — only the team owner can write `team_members`
Found and reproduced on local Supabase while designing 094 (present in production today):

| Gap | Before | After |
|---|---|---|
| Self-promotion | A member could update their **own** row: set `owner_user_id` to themselves, clear `read_only`, set `role = 'owner'` | Only the team creator can update membership rows |
| Join any team | Any signed-in user who knew a team id could **insert** themselves as an accepted member and then read/write that team | Only the team creator can insert membership rows |

The app never needs a coach to write their own membership (invites are created and accepted
server-side with the service role; only the owner toggles view-only or removes coaches in Settings),
so no workflow changes. Reads are unchanged. No data is changed.

### Migration 094 — locks and view-only enforced by the database

| Role | `games` | `lineup_slots` |
|---|---|---|
| **Owner** (team creator, or accepted member with role `owner` issued by the creator) | Everything, incl. lock/unlock and delete | Everything, locked or not |
| **Editor** (accepted member, not view-only) | Create and edit (status, score, notes, Home/Away, innings…), including on locked games. **Cannot** lock/unlock or delete — except tournament **placeholder** games (swap flow) | Full edits while unlocked. On a **locked** game: **only `pitch_count`** may change; positions, batting order, attendance, planned positions, moving rows, inserts and deletes are refused |
| **View-only** | No writes | No writes (pitch counts included) |
| Outsider / anonymous | No access (unchanged) | No access (unchanged) |

- Memberships count only if issued by the team's creator (`owner_user_id = teams.user_id`), so any
  row altered through the 093 gap grants no game/lineup write access.
- Implemented as `BEFORE` triggers (`enforce_game_access`, `trg_lineup_slots_enforce_access`) that
  raise SQLSTATE `42501` with a plain message, so refusals always reach the app as errors — never a
  silent "0 rows updated". Existing RLS policies (who can see/reach rows) are unchanged.
- The pitch-count exception compares the whole row minus `pitch_count`/`updated_at`, so columns
  added later are protected automatically.
- Service-role / maintenance connections (no `auth.uid()`) are unaffected.
- Cascades: deleting a game (owner) removes its lineup as before. A non-owner deleting a season or a
  roster player whose rows sit in a locked game is now refused (it would change a locked lineup).

### App changes (no redesign)
- Shared `src/lib/lineup/permissions.ts` (owner / view-only / locked), used by desktop (same
  behaviour as before) and now **mobile**: 🔒 LOCKED / VIEW ONLY badge, editing tools hidden, taps
  do nothing; Print, Share, views and navigation remain.
- A change refused by the database (e.g. the owner locked the lineup mid-session) shows
  **Reload lineup** instead of Retry; it discards the refused edits and reloads without the
  "Leave site?" prompt. Network failures still show Retry.
- Desktop **Delete** game is shown to owners only (the database now refuses others).
- Pages that used to ignore write errors now say when a change was refused: Pitching (pitch
  counts), in-game position changes (reverted on screen), attendance (stays on the page).

## Release plan
1. **Before anything:** run the read-only audit below against production (separate approval) and
   review the results. Rows in query 1/2 should be investigated before or right after release.
2. Backup/verify per runbook §2 (B1). Confirm PITR or a fresh backup.
3. Merge the PR (CI applies every migration from scratch and runs the local-DB suites).
4. **Database first, then app.** Apply `093` then `094` to production (SQL Editor or a deliberate
   `supabase db push` from a dedicated, afterwards-unlinked session — runbook §4 "Migration process").
   The currently deployed app keeps working: it only hides controls, and refusals surface through
   the existing save-error banner.
5. Let Vercel deploy the merged `main`.
6. Verify (runbook step 8), with real accounts on a throwaway game:
   owner edits + locks; an editor sees 🔒 LOCKED on phone and desktop, cannot change positions, can
   record a pitch count; a view-only coach cannot change anything; outsider access unchanged.
7. Re-run the audit; query 1/2 should be unchanged or reviewed.

## Rollback
- **App:** Vercel Instant Rollback to the previous production deployment (runbook §3a). Safe with
  the migrations in place (the old app only hides controls).
- **094 only** (preferred if lock/view-only enforcement misbehaves; keeps the 093 security fix):

```sql
BEGIN;
DROP TRIGGER IF EXISTS trg_lineup_slots_enforce_access ON public.lineup_slots;
DROP TRIGGER IF EXISTS enforce_game_access ON public.games;
DROP FUNCTION IF EXISTS public.enforce_lineup_access();
DROP FUNCTION IF EXISTS public.enforce_game_access();
DROP FUNCTION IF EXISTS public.team_access_role(uuid);
DROP FUNCTION IF EXISTS public.season_team_id(uuid);
-- only if production records migrations in this table:
DELETE FROM supabase_migrations.schema_migrations WHERE version = '094';
COMMIT;
```
  Verified on local Supabase: after this, all pre-094 tests pass, 093 protections remain, and 094
  re-applies cleanly.
- **093** should not be rolled back (it re-opens the membership gaps). If it must be, restore the
  previous `team_members_insert/update/delete` policies from migration 021.

## Read-only audit (do not run against production without approval)

```sql
BEGIN TRANSACTION READ ONLY;

-- 1. Memberships NOT issued by the team's creator (possible use of the 093 gaps)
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
Returns ids, flags and timestamps only (no names or emails). Validated locally: empty on clean data,
and it reports an injected self-issued `owner` membership.

## Follow-up work (not in this release)
View-only coaches can still **write** these tables (their policies admit any accepted member):
`players` (roster), `seasons`, `pitcher_plans`, `game_extra_pitchers` (extra pitchers on a game),
`player_eval_notes`, `tournaments`. Same for any membership row flagged by audit query 1 until it is
reviewed. Extend the 094 approach (role check + `42501`) table by table, with tests.

Other known limits: concurrent edits are last-write-wins per row; the database does not enforce one
player per position or the bench limit (the app does); browser Back/Forward can't be held (see #4).
