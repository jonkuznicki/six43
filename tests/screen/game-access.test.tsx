// @vitest-environment jsdom
/**
 * Games screens under migration 094's rules: controls the database would
 * refuse aren't offered, and a refused or failed write is reported instead of
 * the item silently disappearing (or the page reloading as if it worked).
 * The database side is tested in tests/rls/l3-cascades-and-swap.test.ts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createFakeSupabase, type FakeSupabase } from './fakeSupabase'

const fake: { current: FakeSupabase } = { current: null as any }
vi.mock('../../src/lib/supabase', () => ({ createClient: () => fake.current.client }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/games',
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a>,
}))

import GamePreviewPanel from '../../src/app/games/GamePreviewPanel'
import SyncPanel from '../../src/app/games/SyncPanel'

const OWNER_ONLY = { code: '42501', message: 'Only the team owner can delete this game.' }
const game = (over: Record<string, any> = {}) => ({
  id: 'game-1', season_id: 'season-1', opponent: 'Eastside Tigers', game_date: '2026-12-20',
  game_time: null, location: 'Home', status: 'scheduled', notes: null, locked: false,
  is_placeholder: false, tournament_id: null, innings_played: 6, ...over,
})

beforeEach(() => { fake.current = createFakeSupabase({ games: [game()] }) })
afterEach(() => { cleanup(); vi.unstubAllGlobals() })

describe('game preview panel', () => {
  const open = (role: any, g = game()) =>
    render(<GamePreviewPanel game={g} inningsPerGame={6} teamName="Six43" role={role} />)

  it('owner can delete a game', () => {
    open('owner')
    expect(screen.getByText('Delete game')).toBeTruthy()
  })

  it('editor: no Delete on a real game, Delete on a tournament placeholder', () => {
    open('editor')
    expect(screen.queryByText('Delete game')).toBeNull()
    cleanup()
    open('editor', game({ is_placeholder: true }))
    expect(screen.getByText('Delete game')).toBeTruthy()
  })

  it('view-only coach: no Edit or Delete, and box score inputs are read-only', async () => {
    open('viewer', game({ status: 'final' }))
    expect(screen.queryByText('Delete game')).toBeNull()
    expect(screen.queryByText(/^Edit/)).toBeNull()
    const inputs = screen.getAllByRole('textbox') as HTMLInputElement[]
    expect(inputs.length).toBeGreaterThan(0)
    for (const input of inputs) expect(input.readOnly).toBe(true)
    fireEvent.change(inputs[0], { target: { value: '3' } })
    await new Promise(r => setTimeout(r, 1200))                       // past the autosave delay
    expect(fake.current.writes).toHaveLength(0)
  })

  it('a refused delete is explained and the game stays', async () => {
    const onDeleted = vi.fn()
    fake.current.setWritesFail(OWNER_ONLY)
    render(<GamePreviewPanel game={game()} inningsPerGame={6} role="owner" onDeleted={onDeleted} />)
    fireEvent.click(screen.getByText('Delete game'))
    fireEvent.click(screen.getByText('Yes, delete'))
    expect((await screen.findByRole('alert')).textContent).toBe(OWNER_ONLY.message)
    expect(onDeleted).not.toHaveBeenCalled()
    expect(fake.current.db.games).toHaveLength(1)
  })
})

describe('schedule refresh from GameChanger', () => {
  const changes = [
    { type: 'new', opponent: 'North Stars', game_date: '2026-12-21', game_time: null },
    { type: 'removed', game_id: 'game-1', opponent: 'Eastside Tigers', game_date: '2026-12-20' },
  ]
  const reload = vi.fn()
  beforeEach(() => {
    reload.mockReset()
    vi.stubGlobal('fetch', vi.fn(async () => ({ ok: true, json: async () => ({ changes }) })))
    Object.defineProperty(window, 'location', { configurable: true, value: { ...window.location, reload } })
  })

  async function check(canDeleteGames: boolean) {
    render(<SyncPanel seasonId="season-1" teamId="team-1" canDeleteGames={canDeleteGames} />)
    fireEvent.click(screen.getByText('↻ Refresh from GameChanger'))
    await screen.findByText('North Stars')
  }

  it('non-owner: removals are shown but can’t be selected, so only the new game is applied', async () => {
    await check(false)
    expect(screen.getByText(/only the team owner can remove games/)).toBeTruthy()
    expect(screen.getAllByRole('checkbox')).toHaveLength(1)
    fireEvent.click(screen.getByText('Apply 1 change'))
    await waitFor(() => expect(reload).toHaveBeenCalled())
    expect(fake.current.writes.map(w => w.op)).toEqual(['insert'])
  })

  it('owner: a failed change is listed and the page does not reload as if it worked', async () => {
    await check(true)
    fake.current.setWritesFail(OWNER_ONLY)
    fireEvent.click(screen.getByText('Apply 2 changes'))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('0 of 2 changes applied')
    expect(alert.textContent).toContain('Eastside Tigers (Only the team owner can delete this game.)')
    expect(reload).not.toHaveBeenCalled()
  })
})
