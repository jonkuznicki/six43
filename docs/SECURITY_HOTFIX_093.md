# Security hotfix 093: team membership writes

Migration `supabase/migrations/093_team_members_owner_only_writes.sql`. Database only; no
application code changes. Follows [`DEPLOYMENT_RUNBOOK.md`](DEPLOYMENT_RUNBOOK.md). Not yet applied
to production.

## The vulnerability (present in production)
Reproduced on local Supabase with ordinary signed-in accounts:

1. **Join any team.** The `team_members` insert policy only required `owner_user_id = auth.uid()`
   and never checked that the caller owns `team_id`. Anyone who knew a team's id could add
   themselves as an accepted member (even with role `owner`) and then read and write that team's
   roster, games and lineups. Team ids appear in ordinary URLs (`/games?teamId=…`), and removed
   staff already know theirs.
2. **Self-promotion.** The update policy let a member update their own row, and its check only
   required `owner_user_id = auth.uid()`. A member (including a view-only coach) could set
   `owner_user_id` to themselves, clear `read_only`, set `role = 'owner'`, or move the row.

## The fix
| | Before | After |
|---|---|---|
| Insert membership | Anyone (`owner_user_id = me`) | Team creator only, for their own team |
| Update membership | The issuer, or the member on their own row | Team creator only; can't move rows to another team |
| Delete membership | The issuer (`owner_user_id = me`) | Team creator only |
| Read memberships | Issuer, the member, colleagues of the same issuer | Same, **plus** the team creator sees every row of their own team |

The read addition matters for cleanup: a row created through gap 1 names the intruder as issuer, so
before 093 the real owner could not see it in Settings, and could not remove it from the app.

`public.is_team_creator(team_id)` (SECURITY DEFINER, `search_path = public`) checks
`teams.user_id = auth.uid()` without RLS, avoiding recursion between the `teams` and
`team_members` policies. Executable by `anon` (returns false), `authenticated` and `service_role`;
`anon` needs it because `teams`' member-read policy reads `team_members`.

### Unchanged
- Invitations are created and accepted server-side with the service role (`/api/invite/create`,
  `/api/invite/[token]/accept`, `/api/invite/auto-accept`, `/auth/callback`), which bypasses RLS.
- The owner's Settings actions (Staff tab): toggle **Can edit / View only**, **Remove** a coach,
  revoke a pending invite.
- No data is changed. No other table, policy or function is touched.

## Verification (local Supabase only)
- `tests/rls/r7-team-members-writes.test.ts` — 19 tests: self-escalation in every field, moving or
  re-assigning a membership, editing or removing colleagues, joining a team as an outsider,
  claiming a pending invite, cross-team inserts/moves by another owner, anonymous access (empty, no
  error), the owner's Settings writes, service-role invite flows, and pre-existing intruder rows.
  Without 093, the 7 escalation tests fail; with it, all pass.
- Real routes and the real Settings page against a local dev server (headless Chrome): invite an
  existing user, invite a new email + public invite lookup, auto-accept on sign-in, accept by token
  with a different account, toggle view-only, remove a coach, and see + remove a pre-existing
  intruder row — 14/14.
- Full suites: unit/screen, type-check, build, all local database tests.
- Not exercised end to end: the magic-link `/auth/callback` path (needs an emailed code); it
  performs the same service-role update as auto-accept, which is tested.

## Rows created before the fix (cleanup)
093 blocks new unauthorised memberships. **It does not remove existing ones**: a row created
through the gaps keeps the access accepted members have until someone removes it. After 093 the
team's owner can see such rows in Settings → Staff (shown by email, or as `Coach xxxxxxxx…` when
there is none) and remove them there. No row should be removed without review; run the audit
first.

### Read-only audit
```sql
BEGIN TRANSACTION READ ONLY;

-- Q1. Memberships NOT issued by the team's creator.
SELECT tm.id                                AS membership_id,
       tm.team_id,
       tm.role,
       tm.read_only,
       tm.accepted_at IS NOT NULL           AS accepted,
       tm.owner_user_id = tm.user_id        AS issuer_is_the_member,
       tm.invite_email IS NOT NULL          AS came_from_an_invite,
       tm.created_at
FROM public.team_members tm
JOIN public.teams t ON t.id = tm.team_id
WHERE tm.owner_user_id IS DISTINCT FROM t.user_id
ORDER BY tm.created_at DESC;

-- Q2. Memberships with role 'owner' (the app only ever assigns 'coach').
SELECT tm.id                                AS membership_id,
       tm.team_id,
       tm.read_only,
       tm.accepted_at IS NOT NULL           AS accepted,
       tm.owner_user_id = t.user_id         AS issued_by_team_creator,
       tm.created_at
FROM public.team_members tm
JOIN public.teams t ON t.id = tm.team_id
WHERE tm.role = 'owner'
ORDER BY tm.created_at DESC;

-- Q3. Summary.
SELECT count(*)                                                            AS total_memberships,
       count(*) FILTER (WHERE tm.accepted_at IS NOT NULL)                  AS accepted,
       count(*) FILTER (WHERE tm.accepted_at IS NULL)                      AS pending_invites,
       count(*) FILTER (WHERE tm.owner_user_id IS DISTINCT FROM t.user_id) AS flagged_q1,
       count(*) FILTER (WHERE tm.role = 'owner')                           AS flagged_q2,
       count(DISTINCT tm.team_id) FILTER (WHERE tm.owner_user_id IS DISTINCT FROM t.user_id
                                          OR tm.role = 'owner')            AS teams_affected
FROM public.team_members tm
JOIN public.teams t ON t.id = tm.team_id;

ROLLBACK;
```

**Reading the results**
- `READ ONLY` + `ROLLBACK`: the database rejects any write inside this transaction.
- Output is ids, flags and timestamps only — no names or emails.
- **Q1 empty and Q2 empty** → no sign the gaps were used. Expected outcome.
- **Q1 rows**: each is a membership whose issuer isn't the team's creator.
  - `issuer_is_the_member = true, came_from_an_invite = false` → most likely an outsider who
    inserted themselves (gap 1).
  - `issuer_is_the_member = true, came_from_an_invite = true` → most likely a real invitee who
    later promoted themselves (gap 2); `created_at` is when they were invited, not when the row was
    changed (the table keeps no change history).
  - `accepted = true` rows have, or had, working access to that team.
- **Q2 rows**: role `owner` only grants extra power in the app UI (and, after 094, in the lineup
  rules if issued by the creator). Any row here deserves review; with `issued_by_team_creator =
  false` it also appears in Q1.
- **Q3** gives totals so the result can be recorded in the release notes.
- Validated locally: all zeros on clean data; with an injected outsider row, an injected
  self-promoted row and a normal invite, it flagged exactly the two bad rows.

Any cleanup (removing or restoring rows) needs separate approval; for a self-promoted coach the
fix is to set `owner_user_id` back to the creator and restore `role`/`read_only`, not to delete.

## Release plan
1. Review and run the audit against production (separate approval). Record Q3.
2. Confirm a current backup and the restore procedure (runbook §2 B1, `DATABASE_RECOVERY.md`).
3. Merge the PR (CI rebuilds the database from every migration and runs the security suites).
4. Apply `093` to production (SQL Editor, or a deliberate `supabase db push` from a dedicated,
   afterwards-unlinked session). No app deploy is required; the merge deploys an unchanged app.
5. Verify with real accounts: owner invites a coach, coach accepts, owner toggles view-only and
   removes them; a second account cannot add itself to the team.
6. Re-run the audit; review any flagged rows with the team owner before changing them.

## Rollback (re-opens both gaps — use only if 093 itself breaks something)
```sql
BEGIN;
DROP POLICY IF EXISTS "team_members_select" ON public.team_members;
CREATE POLICY "team_members_select" ON public.team_members FOR SELECT
  USING (owner_user_id = auth.uid() OR user_id = auth.uid()
         OR owner_user_id IN (SELECT public.get_my_owner_user_ids()));
DROP POLICY IF EXISTS "team_members_insert" ON public.team_members;
CREATE POLICY "team_members_insert" ON public.team_members FOR INSERT
  WITH CHECK (owner_user_id = auth.uid());
DROP POLICY IF EXISTS "team_members_update" ON public.team_members;
CREATE POLICY "team_members_update" ON public.team_members FOR UPDATE
  USING (owner_user_id = auth.uid() OR user_id = auth.uid())
  WITH CHECK (owner_user_id = auth.uid());
DROP POLICY IF EXISTS "team_members_delete" ON public.team_members;
CREATE POLICY "team_members_delete" ON public.team_members FOR DELETE
  USING (owner_user_id = auth.uid());
DROP FUNCTION IF EXISTS public.is_team_creator(uuid);
-- only if production records migrations in this table:
DELETE FROM supabase_migrations.schema_migrations WHERE version = '093';
COMMIT;
```
Verified locally: restores the exact pre-093 behaviour (the 7 escalation tests fail again, all
others pass) and 093 re-applies cleanly afterwards.

## Follow-ups (not in this hotfix)
- **Read scope:** the existing read rule (`owner_user_id IN get_my_owner_user_ids()`) lets a coach
  on one of an owner's teams read the membership rows — including invite emails — of that owner's
  *other* teams. Read-only exposure; tighten separately.
- View-only coaches can still write `players`, `seasons`, `pitcher_plans`, `game_extra_pitchers`,
  `player_eval_notes`, `tournaments`; lineup/game enforcement ships with 094.
- Rows flagged by the audit keep their access until reviewed and removed.
