-- ============================================================
-- Six43 – Migration 095: atomic tournament placeholder swap
-- ============================================================
-- The swap (/api/tournaments/swap) replaces a tournament placeholder game with
-- the real game: it copies the tournament context and notes onto the real game,
-- clears the real game's auto-created lineup rows, moves the placeholder's
-- lineup, pitcher plans and extra pitchers onto the real game, then deletes the
-- placeholder.
--
-- Until now those were five separate requests whose errors were ignored. If a
-- middle step was refused (e.g. the real game's lineup is locked, migration
-- 094) the placeholder was still deleted, and the lineup rows still attached
-- to it were deleted with it.
--
-- This function performs every step in ONE transaction: any error (a
-- permission refusal, a locked lineup, a uniqueness conflict) rolls the whole
-- swap back and is returned to the caller. It runs with the CALLER's
-- privileges (SECURITY INVOKER), so the existing RLS policies and the 094
-- triggers apply exactly as they do to the individual requests.
--
-- Lineup rows are not MOVED: from 094 a lineup row can never change game. The
-- placeholder's rows are deleted (checked against the placeholder) and
-- re-created on the real game with the same ids and values (checked against
-- the real game). No table references lineup_slots.id, so ids can be reused.
--
-- Kept separate from 094 so 094 can be rolled back on its own without breaking
-- the app's swap; it works the same with or without 094.
-- ============================================================

CREATE OR REPLACE FUNCTION public.swap_tournament_placeholder(
  p_placeholder_id uuid,
  p_real_game_id   uuid,
  p_notes          text
)
RETURNS uuid
LANGUAGE plpgsql SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  ph    record;
  rg    record;
  n     bigint;
  slots public.lineup_slots[];
BEGIN
  IF p_placeholder_id IS NULL OR p_real_game_id IS NULL OR p_placeholder_id = p_real_game_id THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Choose a placeholder and a different real game.';
  END IF;

  SELECT id, is_placeholder, tournament_id, game_type, season_id INTO ph
    FROM games WHERE id = p_placeholder_id FOR UPDATE;
  IF NOT FOUND OR NOT COALESCE(ph.is_placeholder, false) THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Not a placeholder game.';
  END IF;

  SELECT id, season_id INTO rg FROM games WHERE id = p_real_game_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION USING ERRCODE = 'P0002', MESSAGE = 'Game not found.';
  END IF;
  IF ph.season_id IS DISTINCT FROM rg.season_id THEN
    RAISE EXCEPTION USING ERRCODE = '22023', MESSAGE = 'Games must be in the same season.';
  END IF;

  -- 1. Tournament context + merged notes onto the real game
  UPDATE games SET tournament_id = ph.tournament_id, game_type = ph.game_type, notes = p_notes
   WHERE id = p_real_game_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'You don''t have permission to change this game.';
  END IF;

  -- 2. Clear the real game's auto-created lineup rows
  DELETE FROM lineup_slots WHERE game_id = p_real_game_id;

  -- 3. Re-create the placeholder's lineup on the real game (same ids and
  --    values), then move its pitcher plans and extra pitchers
  SELECT COALESCE(array_agg(ls), '{}') INTO slots FROM lineup_slots ls WHERE ls.game_id = p_placeholder_id;
  DELETE FROM lineup_slots WHERE game_id = p_placeholder_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> cardinality(slots) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Some of the placeholder''s lineup couldn''t be moved, so nothing was changed.';
  END IF;
  INSERT INTO lineup_slots
    SELECT (jsonb_populate_record(NULL::public.lineup_slots, to_jsonb(s) || jsonb_build_object('game_id', p_real_game_id))).*
    FROM unnest(slots) AS s;

  UPDATE pitcher_plans       SET game_id = p_real_game_id WHERE game_id = p_placeholder_id;
  UPDATE game_extra_pitchers SET game_id = p_real_game_id WHERE game_id = p_placeholder_id;

  -- Nothing may be left for the placeholder's delete to take with it.
  IF EXISTS (SELECT 1 FROM lineup_slots        WHERE game_id = p_placeholder_id)
  OR EXISTS (SELECT 1 FROM pitcher_plans       WHERE game_id = p_placeholder_id)
  OR EXISTS (SELECT 1 FROM game_extra_pitchers WHERE game_id = p_placeholder_id) THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'Some of the placeholder''s lineup couldn''t be moved, so nothing was changed.';
  END IF;

  -- 4. Delete the placeholder
  DELETE FROM games WHERE id = p_placeholder_id;
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n <> 1 THEN
    RAISE EXCEPTION USING ERRCODE = '42501', MESSAGE = 'You don''t have permission to remove the placeholder game.';
  END IF;

  RETURN p_real_game_id;
END
$$;

REVOKE ALL ON FUNCTION public.swap_tournament_placeholder(uuid, uuid, text) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.swap_tournament_placeholder(uuid, uuid, text) TO authenticated;
