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
-- Reads are unchanged. No data is changed. Rows that may already have been
-- altered this way are found by the read-only audit query shipped with this
-- release (docs), for review before any cleanup.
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

REVOKE ALL ON FUNCTION public.is_team_creator(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_team_creator(uuid) TO authenticated, service_role;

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
