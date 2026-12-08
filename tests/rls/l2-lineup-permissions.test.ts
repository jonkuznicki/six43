/**
 * L2: lineup locks and view-only access are enforced by the DATABASE
 * (migration 094; memberships it relies on are protected by 093), not just by
 * hiding controls. Runs against the
 * LOCAL Supabase stack only. Every denied write must return an error and
 * leave the data unchanged; every allowed workflow must keep working.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { anonClient, createTeamWithGame, createUser, deleteUsers, serviceClient, type TeamFixture, type TestUser } from './helpers'
import { toSlotRow, writeLineupRows } from '../../src/lib/lineup/persist'

let owner: TestUser, editor: TestUser, viewer: TestUser, outsider: TestUser, forged: TestUser
let team: TeamFixture

const svc = () => serviceClient()
const START = ['P', 'SS', 'Bench']

async function member(user: TestUser, opts: { readOnly?: boolean; ownerUserId?: string; role?: string } = {}) {
  const { data, error } = await svc().from('team_members').insert({
    team_id: team.teamId, owner_user_id: opts.ownerUserId ?? owner.id, user_id: user.id, invite_email: user.email,
    role: opts.role ?? 'coach', read_only: opts.readOnly ?? false, accepted_at: new Date().toISOString(),
  }).select('id').single()
  if (error) throw new Error(`member: ${error.message}`)
  return data!.id as string
}
async function slots(gameId = team.gameId) {
  const { data, error } = await svc().from('lineup_slots')
    .select('id, game_id, player_id, inning_positions, availability, batting_order, pitch_count').eq('game_id', gameId).order('player_id')
  if (error) throw new Error(error.message)
  return data!
}
async function game(gameId = team.gameId) {
  return (await svc().from('games').select('*').eq('id', gameId).maybeSingle()).data
}
async function setLocked(locked: boolean) {
  await svc().from('games').update({ locked }).eq('id', team.gameId)
}
async function newGame(extra: Record<string, unknown> = {}) {
  const { data, error } = await svc().from('games').insert({
    season_id: team.seasonId, opponent: 'Throwaway', game_date: '2026-06-01', status: 'scheduled', ...extra,
  }).select('id').single()
  if (error) throw new Error(error.message)
  return data!.id as string
}
const denied = (error: { code?: string } | null) => {
  expect(error, 'expected the database to refuse this write').not.toBeNull()
  expect(error!.code).toBe('42501')
}

beforeAll(async () => {
  owner = await createUser('l2-owner')
  editor = await createUser('l2-editor')
  viewer = await createUser('l2-viewer')
  outsider = await createUser('l2-outsider')
  forged = await createUser('l2-forged')
  team = await createTeamWithGame(owner.id, 'L2-Hawks')
  await member(editor)
  await member(viewer, { readOnly: true })
  // A membership row NOT issued by the team's creator (what the closed 093
  // gap could have produced): it must grant no write access.
  await member(forged, { ownerUserId: forged.id, role: 'owner' })
})

afterAll(async () => { await deleteUsers([owner, editor, viewer, outsider, forged]) })

beforeEach(async () => {
  await setLocked(false)
  const rows = await slots()
  await svc().from('lineup_slots').update({ inning_positions: START, availability: 'available', batting_order: 1, pitch_count: null }).eq('id', rows[0].id)
  await svc().from('lineup_slots').update({ inning_positions: ['C', 'Bench', 'CF'], availability: 'available', batting_order: 2, pitch_count: null }).eq('id', rows[1].id)
  await svc().from('games').update({ notes: null, status: 'final', location: null }).eq('id', team.gameId)
})

// Membership write rules (migration 093) are covered in r7-team-members-writes.test.ts.

// ── games (migration 094) ────────────────────────────────────────────────────
describe('games', () => {
  it('view-only coaches cannot edit or create games', async () => {
    denied((await viewer.client.from('games').update({ notes: 'x' }).eq('id', team.gameId)).error)
    expect((await game())!.notes).toBeNull()
    denied((await viewer.client.from('games').insert({ season_id: team.seasonId, opponent: 'X', game_date: '2026-06-02' })).error)
  })

  it('editors can create games and edit game details, including on a locked game', async () => {
    const { data, error } = await editor.client.from('games').insert({ season_id: team.seasonId, opponent: 'New', game_date: '2026-06-03' }).select('id').single()
    expect(error).toBeNull()
    await svc().from('games').delete().eq('id', data!.id)
    await setLocked(true)
    expect((await editor.client.from('games').update({ status: 'in_progress', notes: 'gameday', location: 'Away' }).eq('id', team.gameId)).error).toBeNull()
    expect((await game())).toMatchObject({ status: 'in_progress', notes: 'gameday', location: 'Away' })
  })

  it('only the owner can lock or unlock a lineup', async () => {
    denied((await editor.client.from('games').update({ locked: true }).eq('id', team.gameId)).error)
    expect((await game())!.locked).toBe(false)
    denied((await editor.client.from('games').insert({ season_id: team.seasonId, opponent: 'X', game_date: '2026-06-04', locked: true })).error)
    expect((await owner.client.from('games').update({ locked: true }).eq('id', team.gameId)).error).toBeNull()
    denied((await editor.client.from('games').update({ locked: false }).eq('id', team.gameId)).error)
    expect((await owner.client.from('games').update({ locked: false }).eq('id', team.gameId)).error).toBeNull()
  })

  it('only the owner can delete a game (its lineup goes with it)', async () => {
    const g = await newGame()
    await svc().from('lineup_slots').insert({ game_id: g, player_id: team.playerIds[0] })
    denied((await editor.client.from('games').delete().eq('id', g)).error)
    denied((await viewer.client.from('games').delete().eq('id', g)).error)
    expect(await game(g)).not.toBeNull()
    expect((await owner.client.from('games').delete().eq('id', g)).error).toBeNull()
    expect(await game(g)).toBeNull()
    expect(await slots(g)).toEqual([])
  })

  it('a forged membership grants no write access', async () => {
    denied((await forged.client.from('games').update({ notes: 'forged' }).eq('id', team.gameId)).error)
    const { error } = await writeLineupRows(forged.client, [{ ...toSlotRow((await slots())[0]), inning_positions: ['C', null, null] }])
    denied(error)
    expect((await slots())[0].inning_positions).toEqual(START)
  })
})

// ── lineup_slots (migration 094) ─────────────────────────────────────────────
describe('lineups: unlocked game', () => {
  it('editors can save a swap (both rows, one atomic write) and pitch counts are preserved', async () => {
    await svc().from('lineup_slots').update({ pitch_count: 42 }).eq('id', (await slots())[0].id)
    const [a, b] = await slots()
    const { error } = await writeLineupRows(editor.client, [
      { ...toSlotRow(a), inning_positions: ['C', 'SS', 'Bench'] },
      { ...toSlotRow(b), inning_positions: ['P', 'Bench', 'CF'] },
    ])
    expect(error).toBeNull()
    const [a2, b2] = await slots()
    expect([a2.inning_positions[0], b2.inning_positions[0]]).toEqual(['C', 'P'])
    expect(a2.pitch_count).toBe(42)
  })

  it('view-only coaches cannot change anything, pitch counts included', async () => {
    const [a] = await slots()
    denied((await writeLineupRows(viewer.client, [{ ...toSlotRow(a), inning_positions: ['C', null, null] }])).error)
    denied((await viewer.client.from('lineup_slots').update({ pitch_count: 30 }).eq('id', a.id)).error)
    denied((await viewer.client.from('lineup_slots').update({ availability: 'absent' }).eq('id', a.id)).error)
    expect((await slots())[0]).toMatchObject({ inning_positions: START, pitch_count: null, availability: 'available' })
  })

  it('editors can add and remove lineup rows (attendance / new game flows)', async () => {
    const g = await newGame()
    const ins = await editor.client.from('lineup_slots').insert({ game_id: g, player_id: team.playerIds[0] }).select('id').single()
    expect(ins.error).toBeNull()
    expect((await editor.client.from('lineup_slots').delete().eq('id', ins.data!.id)).error).toBeNull()
    await svc().from('games').delete().eq('id', g)
  })
})

describe('lineups: locked game', () => {
  beforeEach(async () => { await setLocked(true) })

  it('editors cannot change positions (builder save is refused whole, nothing changes)', async () => {
    const [a, b] = await slots()
    denied((await writeLineupRows(editor.client, [
      { ...toSlotRow(a), inning_positions: ['C', 'SS', 'Bench'] },
      { ...toSlotRow(b), inning_positions: ['P', 'Bench', 'CF'] },
    ])).error)
    const [a2, b2] = await slots()
    expect([a2.inning_positions, b2.inning_positions]).toEqual([START, ['C', 'Bench', 'CF']])
  })

  it('editors cannot change batting order or attendance', async () => {
    const [a] = await slots()
    denied((await editor.client.from('lineup_slots').update({ batting_order: 5 }).eq('id', a.id)).error)
    denied((await editor.client.from('lineup_slots').update({ availability: 'absent' }).eq('id', a.id)).error)
    expect((await slots())[0]).toMatchObject({ batting_order: 1, availability: 'available' })
  })

  it('editors CAN record a pitch count (the only allowed change)', async () => {
    const [a] = await slots()
    expect((await editor.client.from('lineup_slots').update({ pitch_count: 37 }).eq('id', a.id)).error).toBeNull()
    expect((await slots())[0]).toMatchObject({ pitch_count: 37, inning_positions: START })
    expect((await editor.client.from('lineup_slots').update({ pitch_count: null }).eq('id', a.id)).error).toBeNull()
  })

  it('a pitch count bundled with any other change is refused whole', async () => {
    const [a] = await slots()
    denied((await editor.client.from('lineup_slots').update({ pitch_count: 50, inning_positions: ['C', 'SS', 'Bench'] }).eq('id', a.id)).error)
    denied((await editor.client.from('lineup_slots').update({ pitch_count: 50, availability: 'absent' }).eq('id', a.id)).error)
    expect((await slots())[0]).toMatchObject({ pitch_count: null, inning_positions: START, availability: 'available' })
  })

  it('editors cannot add, delete or move lineup rows into or out of a locked game', async () => {
    const [a] = await slots()
    denied((await editor.client.from('lineup_slots').delete().eq('id', a.id)).error)
    expect(await slots()).toHaveLength(2)
    const other = await newGame()
    const p = await svc().from('players').insert({ team_id: team.teamId, season_id: team.seasonId, first_name: 'L2-Extra', last_name: 'Synthetic', jersey_number: 99 }).select('id').single()
    if (p.error) throw new Error(p.error.message)
    denied((await editor.client.from('lineup_slots').insert({ game_id: team.gameId, player_id: p.data!.id })).error)
    const moved = await svc().from('lineup_slots').insert({ game_id: other, player_id: p.data!.id }).select('id').single()
    denied((await editor.client.from('lineup_slots').update({ game_id: team.gameId }).eq('id', moved.data!.id)).error)
    denied((await editor.client.from('lineup_slots').update({ game_id: other }).eq('id', a.id)).error)
    await svc().from('games').delete().eq('id', other)
    await svc().from('players').delete().eq('id', p.data!.id)
  })

  it('the owner can still edit everything on a locked game', async () => {
    const [a, b] = await slots()
    expect((await writeLineupRows(owner.client, [
      { ...toSlotRow(a), inning_positions: ['C', 'SS', 'Bench'] },
      { ...toSlotRow(b), inning_positions: ['P', 'Bench', 'CF'] },
    ])).error).toBeNull()
    expect((await owner.client.from('lineup_slots').update({ pitch_count: 12, availability: 'late' }).eq('id', a.id)).error).toBeNull()
    expect((await slots())[0]).toMatchObject({ inning_positions: ['C', 'SS', 'Bench'], pitch_count: 12, availability: 'late' })
  })
})

describe('existing protections and workflows are unchanged', () => {
  it('outsiders and anonymous visitors still cannot write', async () => {
    const [a] = await slots()
    expect((await writeLineupRows(outsider.client, [{ ...toSlotRow(a), inning_positions: ['C', null, null] }])).error).not.toBeNull()
    expect((await writeLineupRows(anonClient() as SupabaseClient, [{ ...toSlotRow(a), inning_positions: ['C', null, null] }])).error).not.toBeNull()
    expect((await slots())[0].inning_positions).toEqual(START)
  })

  it('an editor can complete the tournament placeholder swap (/api/tournaments/swap → 095)', async () => {
    const placeholder = await newGame({ is_placeholder: true })
    const real = await newGame()
    await svc().from('lineup_slots').insert({ game_id: placeholder, player_id: team.playerIds[0], inning_positions: ['P', null, null] })
    await svc().from('lineup_slots').insert({ game_id: real, player_id: team.playerIds[1] })
    const { error } = await editor.client.rpc('swap_tournament_placeholder', { p_placeholder_id: placeholder, p_real_game_id: real, p_notes: '{}' })
    expect(error).toBeNull()
    expect(await game(placeholder)).toBeNull()
    expect((await slots(real)).map(s => s.inning_positions[0])).toEqual(['P'])
    await svc().from('games').delete().eq('id', real)
  })

  it("the pre-095 swap's step of moving lineup rows (game_id update) is refused, so the old route must not run against 094", async () => {
    const placeholder = await newGame({ is_placeholder: true })
    const real = await newGame()
    await svc().from('lineup_slots').insert({ game_id: placeholder, player_id: team.playerIds[0] })
    const { error } = await editor.client.from('lineup_slots').update({ game_id: real }).eq('game_id', placeholder)
    expect(error?.code).toBe('42501')
    expect((await slots(placeholder)).length).toBe(1)
    await svc().from('games').delete().in('id', [placeholder, real])
  })

  it('service-role maintenance is unaffected (e.g. account deletion cascades)', async () => {
    await setLocked(true)
    const g = await newGame({ locked: true })
    await svc().from('lineup_slots').insert({ game_id: g, player_id: team.playerIds[0] })
    expect((await svc().from('games').delete().eq('id', g)).error).toBeNull()
  })
})
