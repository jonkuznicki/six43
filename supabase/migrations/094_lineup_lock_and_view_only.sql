-- ============================================================
-- Six43 – Migration 094: enforce lineup locks and view-only access
-- ============================================================
-- Until now games.locked (054) and team_members.read_only (017) were only
-- honoured by hiding controls in the desktop builder. The database let every
-- accepted team member write games and lineup_slots from any screen.
--
-- Rules enforced here (approved 2026-12-02, season rule 2026-12-07,
-- fixed parents 2026-12-08):
--   owner   = the team's creator, or an accepted member with role 'owner'
--   editor  = an accepted member who is not view-only
--   viewer  = an accepted member marked read_only
--
--   games         viewer: no writes.
--                 editor: create and edit games, except that only the owner
--                         may lock/unlock (games.locked), mark a game as a
--                         placeholder (games.is_placeholder) or delete a
--                         game. Editors may delete UNLOCKED tournament
--                         PLACEHOLDER games, which the tournament swap removes.
--   lineup_slots  viewer: no writes.
--                 editor: full edits while the game is unlocked. On a LOCKED
--                         game an editor may change pitch_count only — any
--                         other column (positions, batting order, attendance,
--                         planned positions, game/player) is rejected, as are
--                         inserts and deletes.
--                 owner:  everything, locked or not.
--   seasons       only the owner may DELETE a season (it removes every game
--                 and lineup in it). Other season writes are unchanged.
--
-- Fixed parents. For every signed-in user (owners included) a row keeps the
-- parent it was created under: games.season_id, seasons.team_id and
-- lineup_slots.game_id cannot be changed. Otherwise a coach could move a
-- locked game or a whole season into a team they own and delete it there,
-- or move a lineup row out of a locked game. Every rule above is therefore
-- evaluated against the row's ORIGINAL parent. The app never moves these
-- rows; the tournament swap (095) re-creates the placeholder's lineup rows
-- on the real game instead of moving them.
--
-- Memberships only count when they were issued by the team's creator
-- (owner_user_id = teams.user_id), so membership rows altered through the
-- policy gap closed in migration 093 grant no write access here.
--
-- Cascades. Deleting a team (creator only, by the teams RLS policy) or a
-- season (owner only, below) removes its games and lineups through ON DELETE
-- CASCADE. Inside that cascade the parent row is already gone, so no role can
-- be derived from it. The triggers let such rows go only when ALL hold:
--   * pg_trigger_depth() > 1    — fired from another trigger (the cascade),
--                                 never by a statement issued directly;
--   * the parent row no longer exists — seasons.team_id, games.season_id and
--                                 lineup_slots.game_id are NOT NULL,
--                                 non-deferrable foreign keys, so outside the
--                                 cascade of the parent's own deletion the
--                                 parent always exists;
--   * the operation is a DELETE (or, for games, the ON DELETE SET NULL of
--                                 games.tournament_id and nothing else).
-- The parent's deletion itself was checked by its own rule before the cascade.
--
-- Implementation: the existing "team access" RLS policies keep deciding who
-- can SEE and REACH a row (unchanged). BEFORE triggers then apply the role
-- and lock rules and raise SQLSTATE 42501 with a clear message, so a denied
-- write always returns an error to the app — never a silent "0 rows".
-- Service-role and maintenance connections (no auth.uid()) are not affected;
-- anonymous users are still stopped by RLS. The helper functions are internal:
-- only the trigger functions (run as their owner) call them.
-- No tables, columns or data are changed.
-- ============================================================

-- ── Role lookup ───────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.team_access_role(p_team uuid)
RETURNS text
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$
  SELECT CASE
    WHEN auth.uid() IS NULL OR p_team IS NULL THEN NULL
    WHEN EXISTS (SELECT 1 FROM teams t WHERE t.id = p_team AND t.user_id = auth.uid()) THEN 'owner'
    ELSE (
      SELECT CASE WHEN tm.role = 'owner' THEN 'owner'
                  WHEN tm.read_only      THEN 'viewer'
                  ELSE 'editor' END
      FROM team_members tm
      JOIN teams t ON t.id = tm.team_id
      WHERE tm.team_id = p_team
        AND tm.user_id = auth.uid()
        AND tm.accepted_at IS NOT NULL
        AND tm.owner_user_id = t.user_id          -- issued by the team's creator
      ORDER BY CASE WHEN tm.role = 'owner' THEN 0 WHEN NOT tm.read_only THEN 1 ELSE 2 END
      LIMIT 1
    )
  END
$$;

CREATE OR REPLACE FUNCTION public.season_team_id(p_season uuid)
RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = public
AS $$ SELECT team_id FROM seasons WHERE id = p_season $$;

-- ── games ─────────────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.enforce_game_access()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  r_old text;
  r_new text;
BEGIN
  IF auth.uid() IS NULL THEN            -- service role / migrations / maintenance
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Cascade from deleting this game's season or team (see header).
  IF TG_OP <> 'INSERT' AND pg_trigger_depth() > 1
     AND NOT EXISTS (SELECT 1 FROM seasons s JOIN teams t ON t.id = s.team_id WHERE s.id = OLD.season_id) THEN
    IF TG_OP = 'DELETE' THEN
      RETURN OLD;
    END IF;
    IF NEW.tournament_id IS NULL
       AND (to_jsonb(NEW) - 'tournament_id') = (to_jsonb(OLD) - 'tournament_id') THEN
      RETURN NEW;                       -- ON DELETE SET NULL from the tournament
    END IF;
  END IF;

  -- A game never changes season (or, through it, team): authorization below is
  -- always evaluated against the game's ORIGINAL season.
  IF TG_OP = 'UPDATE' AND NEW.season_id IS DISTINCT FROM OLD.season_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'parent_fixed',
      MESSAGE = 'A game can''t be moved to another season.';
  END IF;

  IF TG_OP IN ('UPDATE', 'DELETE') THEN r_old := public.team_access_role(public.season_team_id(OLD.season_id)); END IF;
  IF TG_OP = 'INSERT' THEN r_new := public.team_access_role(public.season_team_id(NEW.season_id)); END IF;

  IF TG_OP = 'INSERT' THEN
    IF r_new IS NULL OR r_new = 'viewer' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'view_only',
        MESSAGE = 'You have view-only access to this team, so this change wasn''t saved.';
    END IF;
    IF NEW.locked AND r_new <> 'owner' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'owner_only',
        MESSAGE = 'Only the team owner can lock a lineup.';
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF r_old IS NULL OR r_old = 'viewer' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'view_only',
        MESSAGE = 'You have view-only access to this team, so this change wasn''t saved.';
    END IF;
    IF NEW.locked IS DISTINCT FROM OLD.locked AND r_old <> 'owner' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'owner_only',
        MESSAGE = 'Only the team owner can lock or unlock a lineup.';
    END IF;
    -- Editors may delete placeholders, so only the owner may turn a game into
    -- one (or back).
    IF NEW.is_placeholder IS DISTINCT FROM OLD.is_placeholder AND r_old <> 'owner' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'owner_only',
        MESSAGE = 'Only the team owner can change whether a game is a tournament placeholder.';
    END IF;
    RETURN NEW;
  END IF;

  -- DELETE: owners; editors only an unlocked tournament placeholder (swap flow).
  IF r_old = 'owner' OR (r_old = 'editor' AND OLD.is_placeholder AND NOT COALESCE(OLD.locked, false)) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'owner_only',
    MESSAGE = 'Only the team owner can delete a game.';
END
$$;

DROP TRIGGER IF EXISTS enforce_game_access ON games;
CREATE TRIGGER enforce_game_access
  BEFORE INSERT OR UPDATE OR DELETE ON games
  FOR EACH ROW EXECUTE FUNCTION public.enforce_game_access();

-- ── lineup_slots ──────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION public.enforce_lineup_access()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  g_id      uuid;
  g_locked  boolean;
  g_season  uuid;
  r         text;
  pitch_only boolean := false;
BEGIN
  IF auth.uid() IS NULL THEN            -- service role / migrations / maintenance
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- A lineup row never moves to another game: authorization below is always
  -- evaluated against the row's ORIGINAL game.
  IF TG_OP = 'UPDATE' AND NEW.game_id IS DISTINCT FROM OLD.game_id THEN
    RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'parent_fixed',
      MESSAGE = 'A lineup row can''t be moved to another game.';
  END IF;

  -- The only change an editor may make on a locked game: pitch_count.
  IF TG_OP = 'UPDATE' THEN
    pitch_only := (to_jsonb(NEW) - 'pitch_count' - 'updated_at')
                = (to_jsonb(OLD) - 'pitch_count' - 'updated_at');
  END IF;

  -- The game the row belongs to (a one-element loop, so CONTINUE can skip it).
  FOREACH g_id IN ARRAY (
    CASE TG_OP WHEN 'INSERT' THEN ARRAY[NEW.game_id] ELSE ARRAY[OLD.game_id] END
  ) LOOP
    g_locked := NULL; g_season := NULL;
    SELECT g.locked, g.season_id INTO g_locked, g_season FROM games g WHERE g.id = g_id;

    -- Cascade from deleting the game, its season or its team (see header).
    IF TG_OP = 'DELETE' AND pg_trigger_depth() > 1
       AND NOT EXISTS (SELECT 1 FROM games g JOIN seasons s ON s.id = g.season_id
                       JOIN teams t ON t.id = s.team_id WHERE g.id = g_id) THEN
      CONTINUE;
    END IF;

    r := public.team_access_role(public.season_team_id(g_season));

    IF r IS NULL OR r = 'viewer' THEN
      RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'view_only',
        MESSAGE = 'You have view-only access to this team, so this change wasn''t saved.';
    END IF;

    IF r = 'editor' AND g_locked AND NOT pitch_only THEN
      RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'lineup_locked',
        MESSAGE = 'This lineup is locked by the team owner, so this change wasn''t saved.';
    END IF;
  END LOOP;

  RETURN COALESCE(NEW, OLD);
END
$$;

-- Named to sort before trg_lineup_slots_updated_at (same BEFORE UPDATE timing),
-- so the check sees the row before updated_at is stamped (it is ignored anyway).
DROP TRIGGER IF EXISTS trg_lineup_slots_enforce_access ON lineup_slots;
CREATE TRIGGER trg_lineup_slots_enforce_access
  BEFORE INSERT OR UPDATE OR DELETE ON lineup_slots
  FOR EACH ROW EXECUTE FUNCTION public.enforce_lineup_access();

-- ── seasons: only the owner deletes; a season never changes team ──────────────
CREATE OR REPLACE FUNCTION public.enforce_season_access()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NULL THEN            -- service role / migrations / maintenance
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Moving a season to another team would hand its games and lineups to
    -- that team's owner. Other season edits are unchanged by this migration.
    IF NEW.team_id IS DISTINCT FROM OLD.team_id THEN
      RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'parent_fixed',
        MESSAGE = 'A season can''t be moved to another team.';
    END IF;
    RETURN NEW;
  END IF;

  -- DELETE. Cascade from deleting the team (creator only, by RLS; see header).
  IF pg_trigger_depth() > 1 AND NOT EXISTS (SELECT 1 FROM teams t WHERE t.id = OLD.team_id) THEN
    RETURN OLD;
  END IF;

  IF public.team_access_role(OLD.team_id) = 'owner' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION USING ERRCODE = '42501', HINT = 'owner_only',
    MESSAGE = 'Only the team owner can delete a season.';
END
$$;

DROP TRIGGER IF EXISTS enforce_season_access ON seasons;
CREATE TRIGGER enforce_season_access
  BEFORE UPDATE OR DELETE ON seasons
  FOR EACH ROW EXECUTE FUNCTION public.enforce_season_access();

-- ── Privileges: internal functions are not callable through the API ───────────
-- Triggers run their functions as the function owner, which keeps EXECUTE.
-- (Supabase grants EXECUTE on new functions to anon, authenticated and
-- service_role by default, so each is revoked explicitly.)
REVOKE ALL ON FUNCTION public.team_access_role(uuid)      FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.season_team_id(uuid)        FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.enforce_game_access()       FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.enforce_lineup_access()     FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.enforce_season_access()     FROM PUBLIC, anon, authenticated, service_role;
