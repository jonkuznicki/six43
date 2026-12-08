/**
 * L3: deletes that cascade through games and lineups, and the atomic
 * tournament swap (migrations 094 + 095). LOCAL Supabase stack only.
 *
 * Regression for the 094 review finding: inside a cascade the parent row is
 * already gone, so the first 094 draft refused an OWNER deleting a season or a
 * team that had games. The fix lets cascaded rows go only when the cascade was
 * started by an authorised delete; these tests also prove the exception can't
 * be used for a direct delete.
 *
 * Also the re-parenting bypasses found in the 094 dress-rehearsal review:
 * (A) marking a locked game as a placeholder so an editor may delete it,
 * (B) moving a game, or (C) a season, into a team the coach owns, and moving
 * lineup rows between games. Rows keep their original parent.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { anonClient, createUser, deleteUsers, serviceClient, type TestUser } from './helpers'

const svc = () => serviceClient()
let owner: TestUser, coOwner: TestUser, editor: TestUser, viewer: TestUser, outsider: TestUser, forged: TestUser

const denied = (error: { code?: string } | null) => {
  expect(error, 'expected the database to refuse this write').not.toBeNull()
  expect(error!.code).toBe('42501')
}
async function one<T = any>(q: PromiseLike<{ data: any; error: any }>, what: string): Promise<T> {
  const { data, error } = await q
  if (error) throw new Error(`${what}: ${error.message}`)
  return data
}
const exists = async (table: string, id: string) =>
  !!(await svc().from(table).select('id').eq('id', id).maybeSingle()).data
const count = async (table: string, col: string, val: string) =>
  (await svc().from(table).select('id', { count: 'exact', head: true }).eq(col, val)).count ?? 0

interface World {
  teamId: string; seasonId: string; playerIds: string[]
  unlockedGame: string; lockedGame: string; tournamentId: string; placeholder: string
}

/** A team owned by `teamOwner` with the given members, one season, two players,
 *  an unlocked game, a LOCKED game (both with lineups, a pitcher plan and an
 *  extra pitcher), a tournament and an empty placeholder game in it. */
async function buildWorld(teamOwner: TestUser, label: string, members: { user: TestUser; readOnly?: boolean; role?: string; issuer?: string }[] = []): Promise<World> {
  const s = svc()
  const team = await one(s.from('teams').insert({ user_id: teamOwner.id, name: `L3-${label}` }).select('id').single(), 'team')
  const season = await one(s.from('seasons').insert({ team_id: team.id, name: `L3-${label} 2026`, is_active: true }).select('id').single(), 'season')
  const players = await one<any[]>(s.from('players').insert([
    { team_id: team.id, season_id: season.id, first_name: `${label}-A`, last_name: 'Synthetic', jersey_number: 1 },
    { team_id: team.id, season_id: season.id, first_name: `${label}-B`, last_name: 'Synthetic', jersey_number: 2 },
  ]).select('id'), 'players')
  const tournament = await one(s.from('tournaments').insert({ season_id: season.id, name: `L3-${label} Cup`, start_date: '2026-06-01', end_date: '2026-06-02' }).select('id').single(), 'tournament')
  const games = await one<any[]>(s.from('games').insert([
    // Same keys on every row: PostgREST sends NULL (not the default) for a missing key.
    { season_id: season.id, opponent: 'Unlocked', game_date: '2026-05-01', locked: false, is_placeholder: false, tournament_id: null },
    { season_id: season.id, opponent: 'Locked', game_date: '2026-05-02', locked: true, is_placeholder: false, tournament_id: tournament.id },
    { season_id: season.id, opponent: 'TBD', game_date: '2026-06-01', locked: false, is_placeholder: true, tournament_id: tournament.id },
  ]).select('id, opponent'), 'games')
  const id = (o: string) => games.find(g => g.opponent === o)!.id as string
  for (const g of [id('Unlocked'), id('Locked')]) {
    await one(s.from('lineup_slots').insert(players.map((p, i) => ({ game_id: g, player_id: p.id, inning_positions: i ? ['C'] : ['P'] }))).select('id'), 'slots')
    await one(s.from('pitcher_plans').insert({ game_id: g, player_id: players[0].id, pitcher_slot: 1 }).select('id'), 'plan')
    await one(s.from('game_extra_pitchers').insert({ game_id: g, player_id: players[1].id }).select('id'), 'extra')
  }
  for (const m of members) {
    await one(s.from('team_members').insert({
      team_id: team.id, owner_user_id: m.issuer ?? teamOwner.id, user_id: m.user.id, invite_email: m.user.email,
      role: m.role ?? 'coach', read_only: !!m.readOnly, accepted_at: new Date().toISOString(),
    }).select('id'), 'member')
  }
  return {
    teamId: team.id, seasonId: season.id, playerIds: players.map(p => p.id),
    unlockedGame: id('Unlocked'), lockedGame: id('Locked'), tournamentId: tournament.id, placeholder: id('TBD'),
  }
}
const staff = () => [
  { user: coOwner, role: 'owner' },          // accepted member with role 'owner', issued by the creator
  { user: editor },
  { user: viewer, readOnly: true },
  { user: forged, role: 'owner', issuer: forged.id },   // not issued by the creator: grants nothing
]

beforeAll(async () => {
  [owner, coOwner, editor, viewer, outsider, forged] = await Promise.all(
    ['owner', 'coowner', 'editor', 'viewer', 'outsider', 'forged'].map(l => createUser(`l3-${l}`)),
  )
})
afterAll(async () => { await deleteUsers([owner, coOwner, editor, viewer, outsider, forged]) })

// ── seasons ──────────────────────────────────────────────────────────────────
describe('season deletion (owner only; cascades through locked games)', () => {
  it('editors, view-only coaches and forged owners cannot delete a season; outsiders cannot reach it', async () => {
    const w = await buildWorld(owner, 'season-deny', staff())
    for (const u of [editor, viewer, forged]) {
      denied((await u.client.from('seasons').delete().eq('id', w.seasonId)).error)
    }
    const { error, count: n } = await outsider.client.from('seasons').delete({ count: 'exact' }).eq('id', w.seasonId)
    expect(error).toBeNull(); expect(n).toBe(0)
    expect(await exists('seasons', w.seasonId)).toBe(true)
    expect(await count('lineup_slots', 'game_id', w.lockedGame)).toBe(2)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('the owner deletes a season with locked and unlocked games; everything in it goes', async () => {
    const w = await buildWorld(owner, 'season-owner', staff())
    const { error } = await owner.client.from('seasons').delete().eq('id', w.seasonId)
    expect(error).toBeNull()
    expect(await exists('seasons', w.seasonId)).toBe(false)
    for (const g of [w.unlockedGame, w.lockedGame, w.placeholder]) {
      expect(await exists('games', g)).toBe(false)
      expect(await count('lineup_slots', 'game_id', g)).toBe(0)
      expect(await count('pitcher_plans', 'game_id', g)).toBe(0)
      expect(await count('game_extra_pitchers', 'game_id', g)).toBe(0)
    }
    expect(await exists('tournaments', w.tournamentId)).toBe(false)
    expect(await exists('teams', w.teamId)).toBe(true)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('a co-owner (role owner, issued by the creator) can delete a season', async () => {
    const w = await buildWorld(owner, 'season-coowner', staff())
    expect((await coOwner.client.from('seasons').delete().eq('id', w.seasonId)).error).toBeNull()
    expect(await exists('seasons', w.seasonId)).toBe(false)
    await svc().from('teams').delete().eq('id', w.teamId)
  })
})

// ── teams ────────────────────────────────────────────────────────────────────
describe('team deletion (creator only; cascades through locked games)', () => {
  it('only the creator can delete a team; staff and outsiders cannot', async () => {
    const w = await buildWorld(owner, 'team-deny', staff())
    for (const u of [coOwner, editor, viewer, forged, outsider]) {
      const { error, count: n } = await u.client.from('teams').delete({ count: 'exact' }).eq('id', w.teamId)
      expect(error).toBeNull(); expect(n).toBe(0)
    }
    expect(await exists('teams', w.teamId)).toBe(true)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('the creator deletes a team with a locked game; seasons, games, lineups and players go', async () => {
    const w = await buildWorld(owner, 'team-owner', staff())
    expect((await owner.client.from('teams').delete().eq('id', w.teamId)).error).toBeNull()
    expect(await exists('teams', w.teamId)).toBe(false)
    expect(await exists('seasons', w.seasonId)).toBe(false)
    for (const g of [w.unlockedGame, w.lockedGame]) {
      expect(await exists('games', g)).toBe(false)
      expect(await count('lineup_slots', 'game_id', g)).toBe(0)
    }
    for (const p of w.playerIds) expect(await exists('players', p)).toBe(false)
    expect(await count('team_members', 'team_id', w.teamId)).toBe(0)
  })
})

// ── the cascade exception can't be used directly ─────────────────────────────
describe('cascade exception is not a bypass', () => {
  let w: World
  beforeAll(async () => { w = await buildWorld(owner, 'bypass', staff()) })
  afterAll(async () => { await svc().from('teams').delete().eq('id', w.teamId) })

  it('direct deletes of a locked lineup, a game or a season are still refused for non-owners', async () => {
    denied((await editor.client.from('lineup_slots').delete().eq('game_id', w.lockedGame)).error)
    denied((await editor.client.from('games').delete().eq('id', w.lockedGame)).error)
    denied((await editor.client.from('games').delete().eq('id', w.unlockedGame)).error)
    denied((await viewer.client.from('lineup_slots').delete().eq('game_id', w.unlockedGame)).error)
    expect(await count('lineup_slots', 'game_id', w.lockedGame)).toBe(2)
    expect(await exists('games', w.unlockedGame)).toBe(true)
  })

  it('deleting a tournament only clears games.tournament_id; a view-only coach cannot use it to touch games', async () => {
    const t = await one(svc().from('tournaments').insert({ season_id: w.seasonId, name: 'Side Cup', start_date: '2026-07-01', end_date: '2026-07-02' }).select('id').single(), 't')
    await svc().from('games').update({ tournament_id: t.id }).eq('id', w.unlockedGame)
    denied((await viewer.client.from('tournaments').delete().eq('id', t.id)).error)
    expect(await exists('tournaments', t.id)).toBe(true)
    // An editor may delete it: the game stays, only its tournament link is cleared.
    expect((await editor.client.from('tournaments').delete().eq('id', t.id)).error).toBeNull()
    const g = (await svc().from('games').select('tournament_id, locked').eq('id', w.unlockedGame).single()).data!
    expect(g).toEqual({ tournament_id: null, locked: false })
  })
})

// ── rows keep their original parent ──────────────────────────────────────────
describe('no re-parenting around 094 (bypasses A, B, C and lineup moves)', () => {
  let w: World, editorOwn: World, viewerOwn: World, ownerSecond: World
  beforeAll(async () => {
    w = await buildWorld(owner, 'parent', staff())
    editorOwn = await buildWorld(editor, 'editor-own')     // a team the editor owns
    viewerOwn = await buildWorld(viewer, 'viewer-own')     // a team the view-only coach owns
    ownerSecond = await buildWorld(owner, 'owner-second')  // the owner's other team
  })
  afterAll(async () => {
    for (const x of [w, editorOwn, viewerOwn, ownerSecond]) await svc().from('teams').delete().eq('id', x.teamId)
  })
  const untouched = async () => {
    const g = (await svc().from('games').select('season_id, locked, is_placeholder').eq('id', w.lockedGame).single()).data
    expect(g).toEqual({ season_id: w.seasonId, locked: true, is_placeholder: false })
    expect(await count('lineup_slots', 'game_id', w.lockedGame)).toBe(2)
    expect((await svc().from('seasons').select('team_id').eq('id', w.seasonId).single()).data).toEqual({ team_id: w.teamId })
  }
  const noRows = async (q: PromiseLike<{ error: any; count: number | null }>) => {
    const { error, count: n } = await q
    expect(error).toBeNull(); expect(n).toBe(0)
  }

  it('A: only the owner marks a game as a placeholder; editors cannot delete a locked placeholder', async () => {
    denied((await editor.client.from('games').update({ is_placeholder: true }).eq('id', w.lockedGame)).error)
    denied((await editor.client.from('games').delete().eq('id', w.lockedGame)).error)
    denied((await editor.client.from('games').update({ is_placeholder: true }).eq('id', w.unlockedGame)).error)
    denied((await editor.client.from('games').update({ is_placeholder: false }).eq('id', w.placeholder)).error)
    denied((await viewer.client.from('games').update({ is_placeholder: true }).eq('id', w.unlockedGame)).error)
    denied((await forged.client.from('games').update({ is_placeholder: true }).eq('id', w.unlockedGame)).error)
    await noRows(outsider.client.from('games').update({ is_placeholder: true }, { count: 'exact' }).eq('id', w.lockedGame))
    // A placeholder the owner has locked can't be deleted by an editor.
    await svc().from('games').update({ locked: true }).eq('id', w.placeholder)
    denied((await editor.client.from('games').delete().eq('id', w.placeholder)).error)
    await svc().from('games').update({ locked: false }).eq('id', w.placeholder)
    // The owner may change it (and change it back).
    expect((await owner.client.from('games').update({ is_placeholder: true }).eq('id', w.unlockedGame)).error).toBeNull()
    expect((await owner.client.from('games').update({ is_placeholder: false }).eq('id', w.unlockedGame)).error).toBeNull()
    await untouched()
  })

  it('B: nobody signed in moves a game to another season (not even the owner); service role can', async () => {
    denied((await editor.client.from('games').update({ season_id: editorOwn.seasonId }).eq('id', w.lockedGame)).error)
    denied((await editor.client.from('games').update({ season_id: editorOwn.seasonId }).eq('id', w.unlockedGame)).error)
    denied((await viewer.client.from('games').update({ season_id: viewerOwn.seasonId }).eq('id', w.unlockedGame)).error)
    denied((await owner.client.from('games').update({ season_id: ownerSecond.seasonId }).eq('id', w.unlockedGame)).error)
    await noRows(outsider.client.from('games').update({ season_id: editorOwn.seasonId }, { count: 'exact' }).eq('id', w.lockedGame))
    expect((await svc().from('games').update({ season_id: ownerSecond.seasonId }).eq('id', w.unlockedGame)).error).toBeNull()
    expect((await svc().from('games').update({ season_id: w.seasonId }).eq('id', w.unlockedGame)).error).toBeNull()
    await untouched()
  })

  it('C: nobody signed in moves a season to another team; other season edits still work', async () => {
    denied((await editor.client.from('seasons').update({ team_id: editorOwn.teamId }).eq('id', w.seasonId)).error)
    denied((await viewer.client.from('seasons').update({ team_id: viewerOwn.teamId }).eq('id', w.seasonId)).error)
    denied((await owner.client.from('seasons').update({ team_id: ownerSecond.teamId }).eq('id', w.seasonId)).error)
    await noRows(outsider.client.from('seasons').update({ team_id: editorOwn.teamId }, { count: 'exact' }).eq('id', w.seasonId))
    denied((await editor.client.from('seasons').delete().eq('id', w.seasonId)).error)
    expect((await editor.client.from('seasons').update({ name: 'L3-parent renamed' }).eq('id', w.seasonId)).error).toBeNull()
    expect((await svc().from('seasons').update({ team_id: ownerSecond.teamId }).eq('id', w.seasonId)).error).toBeNull()
    expect((await svc().from('seasons').update({ team_id: w.teamId }).eq('id', w.seasonId)).error).toBeNull()
    await untouched()
  })

  it('lineup rows never move to another game: same team, locked, cross-team, any role', async () => {
    const slot = async (g: string) => (await svc().from('lineup_slots').select('id').eq('game_id', g).limit(1).single()).data!.id as string
    const unlockedSlot = await slot(w.unlockedGame), lockedSlot = await slot(w.lockedGame)
    const move = (u: TestUser, id: string, to: string) => u.client.from('lineup_slots').update({ game_id: to }).eq('id', id)
    denied((await move(editor, unlockedSlot, w.placeholder)).error)          // same team, both unlocked
    denied((await move(editor, lockedSlot, w.placeholder)).error)            // out of a locked game
    denied((await move(editor, unlockedSlot, w.lockedGame)).error)           // into a locked game
    denied((await move(editor, lockedSlot, editorOwn.placeholder)).error)    // cross-team, into the editor's own team
    denied((await move(editor, unlockedSlot, editorOwn.placeholder)).error)
    denied((await move(viewer, unlockedSlot, viewerOwn.placeholder)).error)
    denied((await move(owner, unlockedSlot, w.placeholder)).error)           // owners too
    denied((await move(owner, lockedSlot, ownerSecond.placeholder)).error)
    await noRows(outsider.client.from('lineup_slots').update({ game_id: editorOwn.placeholder }, { count: 'exact' }).eq('id', lockedSlot))
    expect(await count('lineup_slots', 'game_id', w.unlockedGame)).toBe(2)
    // Service role can still move a row (maintenance).
    expect((await svc().from('lineup_slots').update({ game_id: w.placeholder }).eq('id', unlockedSlot)).error).toBeNull()
    expect((await svc().from('lineup_slots').update({ game_id: w.unlockedGame }).eq('id', unlockedSlot)).error).toBeNull()
    // Ordinary lineup edits are unaffected.
    expect((await editor.client.from('lineup_slots').update({ pitch_count: 30 }).eq('id', lockedSlot)).error).toBeNull()
    expect((await editor.client.from('lineup_slots').update({ inning_positions: ['1B'] }).eq('id', unlockedSlot)).error).toBeNull()
    await untouched()
  })

  it('legitimate writes still work: create games and placeholders, edit, delete an unlocked placeholder', async () => {
    const g = await one(editor.client.from('games').insert({ season_id: w.seasonId, opponent: 'New', game_date: '2026-08-01' }).select('id').single(), 'editor game')
    expect((await editor.client.from('games').update({ opponent: 'Renamed', notes: 'x' }).eq('id', g.id)).error).toBeNull()
    expect((await editor.client.from('games').update({ notes: 'on a locked game' }).eq('id', w.lockedGame)).error).toBeNull()
    const ph = await one(editor.client.from('games').insert({ season_id: w.seasonId, tournament_id: w.tournamentId, opponent: 'Pool Play 9', game_date: '2026-06-01', is_placeholder: true }).select('id').single(), 'editor placeholder')
    expect((await editor.client.from('games').delete().eq('id', ph.id)).error).toBeNull()
    denied((await editor.client.from('games').delete().eq('id', g.id)).error)
    expect((await owner.client.from('games').delete().eq('id', g.id)).error).toBeNull()
    expect(await exists('games', g.id)).toBe(false)
  })
})

// ── players ──────────────────────────────────────────────────────────────────
describe('player deletion (cascades to lineup rows)', () => {
  it('the owner can delete a player who is in a locked lineup', async () => {
    const w = await buildWorld(owner, 'player-owner', staff())
    expect((await owner.client.from('players').delete().eq('id', w.playerIds[0])).error).toBeNull()
    expect(await exists('players', w.playerIds[0])).toBe(false)
    expect(await count('lineup_slots', 'game_id', w.lockedGame)).toBe(1)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('an editor cannot delete a player in a locked lineup, but can once only unlocked games remain', async () => {
    const w = await buildWorld(owner, 'player-editor', staff())
    denied((await editor.client.from('players').delete().eq('id', w.playerIds[0])).error)
    expect(await exists('players', w.playerIds[0])).toBe(true)
    await svc().from('lineup_slots').delete().eq('game_id', w.lockedGame)
    expect((await editor.client.from('players').delete().eq('id', w.playerIds[0])).error).toBeNull()
    expect(await exists('players', w.playerIds[0])).toBe(false)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('a view-only coach cannot delete a player who has lineup rows', async () => {
    const w = await buildWorld(owner, 'player-viewer', staff())
    denied((await viewer.client.from('players').delete().eq('id', w.playerIds[1])).error)
    expect(await exists('players', w.playerIds[1])).toBe(true)
    await svc().from('teams').delete().eq('id', w.teamId)
  })
})

// ── accounts ─────────────────────────────────────────────────────────────────
describe('account deletion (service role, as /api/account/delete does)', () => {
  it("deleting an owner's account removes their team, including locked games and lineups", async () => {
    const leaving = await createUser('l3-leaving-owner')
    // No staff: see the todo below for owners who have issued memberships.
    const w = await buildWorld(leaving, 'account-owner')
    const { error } = await svc().auth.admin.deleteUser(leaving.id)
    expect(error).toBeNull()
    expect(await exists('teams', w.teamId)).toBe(false)
    expect(await exists('games', w.lockedGame)).toBe(false)
    expect(await count('lineup_slots', 'game_id', w.lockedGame)).toBe(0)
  })

  it("deleting a coach's account removes only their membership", async () => {
    const leaving = await createUser('l3-leaving-coach')
    const w = await buildWorld(owner, 'account-coach', [{ user: leaving }])
    expect((await svc().auth.admin.deleteUser(leaving.id)).error).toBeNull()
    expect(await count('team_members', 'team_id', w.teamId)).toBe(0)
    expect(await exists('games', w.lockedGame)).toBe(true)
    expect(await count('lineup_slots', 'game_id', w.lockedGame)).toBe(2)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  // Pre-existing, independent of 094 (reproduced with the 094 triggers disabled
  // and no games): team_members.owner_user_id references auth.users with NO
  // ACTION, so deleting an owner who has issued any membership fails with
  // 23503. Tracked as follow-up in docs/LINEUP_PERMISSIONS_RELEASE.md.
  it.todo('an owner who has issued memberships can delete their account (team_members_owner_user_id_fkey)')
})

// ── tournament swap (095) ────────────────────────────────────────────────────
describe('tournament swap is atomic', () => {
  const swap = (u: TestUser | { client: any }, ph: string, real: string) =>
    u.client.rpc('swap_tournament_placeholder', { p_placeholder_id: ph, p_real_game_id: real, p_notes: '{"merged":true}' })
  async function placeholderWithLineup(w: World) {
    await one(svc().from('lineup_slots').insert(w.playerIds.map(p => ({ game_id: w.placeholder, player_id: p, inning_positions: ['SS'] }))).select('id'), 'ph slots')
    await one(svc().from('pitcher_plans').insert({ game_id: w.placeholder, player_id: w.playerIds[1], pitcher_slot: 2 }).select('id'), 'ph plan')
    await one(svc().from('game_extra_pitchers').insert({ game_id: w.placeholder, player_id: w.playerIds[0] }).select('id'), 'ph extra')
  }
  async function snapshot(w: World, real: string) {
    const rows = async (t: string, g: string) => (await svc().from(t).select('*').eq('game_id', g).order('id')).data
    return {
      placeholder: await exists('games', w.placeholder),
      realGame: (await svc().from('games').select('tournament_id, game_type, notes').eq('id', real).single()).data,
      phSlots: await rows('lineup_slots', w.placeholder), realSlots: await rows('lineup_slots', real),
      phPlans: await rows('pitcher_plans', w.placeholder), phExtras: await rows('game_extra_pitchers', w.placeholder),
    }
  }

  it('an editor swaps a placeholder into an unlocked game: lineup, plans and extra pitchers move', async () => {
    const w = await buildWorld(owner, 'swap-ok', staff())
    await svc().from('pitcher_plans').delete().eq('game_id', w.unlockedGame)
    await svc().from('game_extra_pitchers').delete().eq('game_id', w.unlockedGame)
    await placeholderWithLineup(w)
    const phSlotIds = ((await svc().from('lineup_slots').select('id').eq('game_id', w.placeholder).order('id')).data ?? []).map(r => r.id)
    const { data, error } = await swap(editor, w.placeholder, w.unlockedGame)
    expect(error).toBeNull(); expect(data).toBe(w.unlockedGame)
    expect(await exists('games', w.placeholder)).toBe(false)
    const real = (await svc().from('games').select('tournament_id, notes').eq('id', w.unlockedGame).single()).data!
    expect(real).toEqual({ tournament_id: w.tournamentId, notes: '{"merged":true}' })
    const realSlots = (await svc().from('lineup_slots').select('inning_positions').eq('game_id', w.unlockedGame)).data!
    expect(realSlots.map(r => r.inning_positions)).toEqual([['SS'], ['SS']])
    // Re-created, not moved: same ids, now on the real game.
    const realIds = ((await svc().from('lineup_slots').select('id').eq('game_id', w.unlockedGame).order('id')).data ?? []).map(r => r.id)
    expect(realIds).toEqual(phSlotIds)
    expect(await count('pitcher_plans', 'game_id', w.unlockedGame)).toBe(1)
    expect(await count('game_extra_pitchers', 'game_id', w.unlockedGame)).toBe(1)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('a refused step (real lineup locked) changes nothing and loses nothing', async () => {
    const w = await buildWorld(owner, 'swap-locked', staff())
    await placeholderWithLineup(w)
    const before = await snapshot(w, w.lockedGame)
    denied((await swap(editor, w.placeholder, w.lockedGame)).error)
    expect(await snapshot(w, w.lockedGame)).toEqual(before)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('the owner can swap into a locked game; an editor cannot swap a placeholder the owner locked', async () => {
    const w = await buildWorld(owner, 'swap-owner', staff())
    await svc().from('pitcher_plans').delete().eq('game_id', w.lockedGame)
    await svc().from('game_extra_pitchers').delete().eq('game_id', w.lockedGame)
    await placeholderWithLineup(w)
    await svc().from('games').update({ locked: true }).eq('id', w.placeholder)
    const before = await snapshot(w, w.unlockedGame)
    denied((await swap(editor, w.placeholder, w.unlockedGame)).error)
    expect(await snapshot(w, w.unlockedGame)).toEqual(before)
    expect((await swap(owner, w.placeholder, w.lockedGame)).error).toBeNull()
    expect(await exists('games', w.placeholder)).toBe(false)
    expect(await count('lineup_slots', 'game_id', w.lockedGame)).toBe(2)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('a conflict part-way through (duplicate pitcher plan) rolls the whole swap back', async () => {
    const w = await buildWorld(owner, 'swap-conflict', staff())
    await placeholderWithLineup(w)
    await one(svc().from('pitcher_plans').insert({ game_id: w.unlockedGame, player_id: w.playerIds[0], pitcher_slot: 2 }).select('id'), 'clash')
    const before = await snapshot(w, w.unlockedGame)
    const { error } = await swap(editor, w.placeholder, w.unlockedGame)
    expect(error?.code).toBe('23505')
    expect(await snapshot(w, w.unlockedGame)).toEqual(before)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('view-only coaches, outsiders and anonymous visitors cannot swap', async () => {
    const w = await buildWorld(owner, 'swap-deny', staff())
    await placeholderWithLineup(w)
    const before = await snapshot(w, w.unlockedGame)
    denied((await swap(viewer, w.placeholder, w.unlockedGame)).error)
    expect((await swap(outsider, w.placeholder, w.unlockedGame)).error).not.toBeNull()
    expect((await swap({ client: anonClient() }, w.placeholder, w.unlockedGame)).error).not.toBeNull()
    expect(await snapshot(w, w.unlockedGame)).toEqual(before)
    await svc().from('teams').delete().eq('id', w.teamId)
  })

  it('refuses a real game that is not a placeholder pair in the same season', async () => {
    const w = await buildWorld(owner, 'swap-invalid', staff())
    expect((await swap(owner, w.unlockedGame, w.lockedGame)).error?.code).toBe('22023')
    expect((await swap(owner, w.placeholder, w.placeholder)).error?.code).toBe('22023')
    await svc().from('teams').delete().eq('id', w.teamId)
  })
})

// ── internal helpers ─────────────────────────────────────────────────────────
describe('internal 094 helpers are not callable through the API', () => {
  it.each(['team_access_role', 'season_team_id'])('%s', async (fn) => {
    const args = fn === 'team_access_role' ? { p_team: '00000000-0000-0000-0000-000000000000' } : { p_season: '00000000-0000-0000-0000-000000000000' }
    expect((await editor.client.rpc(fn, args)).error).not.toBeNull()
    expect((await anonClient().rpc(fn, args)).error).not.toBeNull()
  })
})
