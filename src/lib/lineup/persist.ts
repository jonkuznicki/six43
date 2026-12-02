/**
 * Atomic persistence for lineup rows.
 *
 * Every affected player row is written in ONE request: a multi-row upsert on
 * the primary key, which PostgREST executes as a single INSERT … ON CONFLICT
 * (id) DO UPDATE statement — all rows change together or none do (verified
 * against local Supabase by tests/rls/l1-lineup-writes.test.ts).
 *
 * Rows always carry their current game_id/player_id (required NOT NULL
 * columns), so the statement only ever updates existing rows. RLS is
 * unchanged: the existing lineup_slots policy decides who may write.
 *
 * Limits (by design for Milestone 1): no server-side check for duplicate
 * positions or the bench limit (the client rules enforce them), and no
 * conflict detection between two coaches editing the same game.
 */

import type { SupabaseClient } from '@supabase/supabase-js'

export interface SlotRow {
  id: string
  game_id: string
  player_id: string
  inning_positions: (string | null)[]
  availability: string
  batting_order: number | null
}

export interface WriteError {
  message: string
  code?: string
}

/** The columns the builders persist, taken from a slot as currently shown. */
export function toSlotRow(slot: Record<string, any>): SlotRow {
  return {
    id: slot.id,
    game_id: slot.game_id,
    player_id: slot.player_id,
    inning_positions: [...(slot.inning_positions ?? [])],
    availability: slot.availability ?? 'available',
    batting_order: slot.batting_order ?? null,
  }
}

/** Write all rows in one atomic statement. Resolves with the error, if any. */
export async function writeLineupRows(
  client: Pick<SupabaseClient, 'from'>,
  rows: SlotRow[],
): Promise<{ error: WriteError | null }> {
  if (!rows.length) return { error: null }
  const { error } = await client.from('lineup_slots').upsert(rows, { onConflict: 'id' })
  return { error: error ? { message: error.message, code: (error as any).code } : null }
}

/**
 * The database refused the write for permission reasons (view-only access, a
 * lineup locked by the owner, or no access). Retrying can't help; the coach
 * should reload to see the lineup as it is now.
 */
export function isPermissionError(err: WriteError | null | undefined): boolean {
  if (!err) return false
  return err.code === '42501' || /row-level security|permission|locked by the team owner|view-only access/i.test(err.message)
}

/** Plain-language save error for coaches. */
export function describeWriteError(err: WriteError): string {
  return isPermissionError(err)
    ? 'You don’t have permission to make this change (the lineup may have been locked by the team owner), so it wasn’t saved. Reload to see the current lineup.'
    : 'Your last change wasn’t saved. Check your connection and try again.'
}
