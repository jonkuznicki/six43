-- ============================================================
-- Six43 – Migration 093: only the team owner can write team_members
-- ============================================================
-- Fixes two ways an ordinary signed-in user could change memberships
-- (reproduced on local Supabase before this change):
--
--  1. Self-promotion. "team_members_update" let a member update their OWN
--     row, and its WITH CHECK only required owner_user_id = auth.uid(). A
--     view-only coach could set owner_user_id to themselves, clear read_only
--     and set role = 'owner'.
--  2. Joining any team. "team_members_insert" only required
--     owner_user_id = auth.uid(), never that the caller owns team_id. Anyone
--     who knew a team's id could add themselves as an accepted member and
--     then read and write that team's data.
--
-- The app never needs a coach to write their own membership: invites are
-- created and accepted server-side with the service role (which bypasses
-- RLS), and only the owner changes view-only access or removes coaches
-- (Settings). So writes are now limited to the team's creator.
--
-- Reads: the team creator can now also SEE every membership row of their own
-- team. Previously they only saw rows naming them as owner_user_id, so a row
-- created through gap 2 (owner_user_id = the intruder) was invisible to the
-- owner in Settings and could not be removed from the app. All other read
-- access is unchanged.
--
-- No data is changed. Rows that may already have been created or altered this
-- way are found by the read-only audit (docs/SECURITY_HOTFIX_093.md) and need
-- review before any cleanup.
-- ============================================================

-- Is the signed-in user the creator of this team? SECURITY DEFINER so a
-- team_members policy can consult teams without RLS recursion
-- (teams' member-read policy itself reads team_members).
CREATE OR REPLACE FUNCTION public.is_team_creator(p_team uuid)
RETURNS boolean
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (SELECT 1 FROM teams WHERE id = p_team AND user_id = auth.uid())
$$;

-- Policies run with the caller's privileges, so every role that can query
-- team_members (or teams, whose member-read policy reads team_members) needs
-- EXECUTE. For anon, auth.uid() is NULL and the function returns false.
REVOKE ALL ON FUNCTION public.is_team_creator(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_team_creator(uuid) TO anon, authenticated, service_role;

-- Same read rule as migration 021, plus: the team creator sees all of their team's rows.
DROP POLICY IF EXISTS "team_members_select" ON team_members;
CREATE POLICY "team_members_select"
  ON team_members FOR SELECT
  USING (
    owner_user_id = auth.uid()
    OR user_id = auth.uid()
    OR owner_user_id IN (SELECT public.get_my_owner_user_ids())
    OR public.is_team_creator(team_id)
  );

DROP POLICY IF EXISTS "team_members_insert" ON team_members;
CREATE POLICY "team_members_insert"
  ON team_members FOR INSERT
  WITH CHECK (owner_user_id = auth.uid() AND public.is_team_creator(team_id));

DROP POLICY IF EXISTS "team_members_update" ON team_members;
CREATE POLICY "team_members_update"
  ON team_members FOR UPDATE
  USING (public.is_team_creator(team_id))
  WITH CHECK (owner_user_id = auth.uid() AND public.is_team_creator(team_id));

DROP POLICY IF EXISTS "team_members_delete" ON team_members;
CREATE POLICY "team_members_delete"
  ON team_members FOR DELETE
  USING (public.is_team_creator(team_id));
