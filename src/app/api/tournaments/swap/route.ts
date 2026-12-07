import { NextResponse } from 'next/server'
import { createServerClient } from '../../../../lib/supabase-server'
import { describeChangeError } from '../../../../lib/teamAccess'

// Status for an error from swap_tournament_placeholder (migration 095).
function statusFor(code?: string) {
  if (code === '42501') return 403
  if (code === '22023') return 400
  if (code === 'P0002') return 404
  if (code === '23505') return 409
  return 500
}

export async function POST(request: Request) {
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { placeholder_id, real_game_id } = await request.json()
  if (!placeholder_id || !real_game_id) {
    return NextResponse.json({ error: 'placeholder_id and real_game_id are required' }, { status: 400 })
  }

  // Load both games (RLS ensures ownership)
  const { data: placeholder } = await supabase
    .from('games')
    .select('id, is_placeholder, tournament_id, game_type, notes, season_id')
    .eq('id', placeholder_id)
    .single()

  if (!placeholder?.is_placeholder) {
    return NextResponse.json({ error: 'Not a placeholder game' }, { status: 400 })
  }

  const { data: realGame } = await supabase
    .from('games')
    .select('id, notes, season_id')
    .eq('id', real_game_id)
    .single()

  if (!realGame) {
    return NextResponse.json({ error: 'Game not found' }, { status: 404 })
  }

  if (placeholder.season_id !== realGame.season_id) {
    return NextResponse.json({ error: 'Games must be in the same season' }, { status: 400 })
  }

  // Merge notes: carry placeholder notes into real game
  let mergedNotes = realGame.notes ?? null
  if (placeholder.notes) {
    try {
      const realObj = JSON.parse(realGame.notes ?? '{}')
      const phObj  = JSON.parse(placeholder.notes ?? '{}')
      // Real game data wins; placeholder data fills in any gaps
      mergedNotes = JSON.stringify({ ...phObj, ...realObj })
    } catch {
      mergedNotes = [realGame.notes, placeholder.notes].filter(Boolean).join('\n') || null
    }
  }

  // One transaction, run with the coach's own permissions (migration 095):
  // copy the tournament context + merged notes onto the real game, replace its
  // auto-created lineup with the placeholder's lineup, pitcher plans and extra
  // pitchers, then delete the placeholder. Any refusal or conflict rolls the
  // whole swap back, so nothing attached to the placeholder can be lost.
  const { error } = await supabase.rpc('swap_tournament_placeholder', {
    p_placeholder_id: placeholder_id,
    p_real_game_id:   real_game_id,
    p_notes:          mergedNotes,
  })
  if (error) {
    const message = error.code === '23505'
      ? 'The real game already has pitching plans that clash with the placeholder’s, so nothing was changed. Clear them on the real game and try again.'
      : error.code === '42501'
        ? describeChangeError(error, 'The swap')
        : error.code === '22023' || error.code === 'P0002'
          ? error.message                      // the function's own validation messages
          : 'The swap wasn’t saved, and nothing was changed. Check your connection and try again.'
    return NextResponse.json({ error: message }, { status: statusFor(error.code) })
  }

  return NextResponse.json({ success: true, game_id: real_game_id })
}
