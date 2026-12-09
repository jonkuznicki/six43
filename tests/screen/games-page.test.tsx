// @vitest-environment jsdom
/**
 * Games page (desktop two-panel view): the game list selects a game, and the
 * selected-game card shows status, innings progress, battery, the scoreboard
 * and the right primary action for the coach's role.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createFakeSupabase, installLocalStorage, lineupFixture, type FakeSupabase } from './fakeSupabase'

installLocalStorage()

const fake: { current: FakeSupabase } = { current: null as any }
vi.mock('../../src/lib/supabase', () => ({ createClient: () => fake.current.client }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/games',
}))

import GamesDesktopLayout from '../../src/app/games/GamesDesktopLayout'
import GamePreviewPanel, { BADGE_INK, POSITION_SWATCH } from '../../src/app/games/GamePreviewPanel'
import { contrastRatio } from '../../src/styles/brand'

const game = (over: Record<string, any> = {}) => ({
  id: 'game-1', season_id: 'season-1', opponent: 'Eastside Tigers', game_date: '2099-04-17',
  game_time: '13:30', location: 'Away', status: 'scheduled', notes: null, locked: false,
  is_placeholder: false, tournament_id: null, innings_played: 6, ...over,
})

beforeEach(() => {
  fake.current = createFakeSupabase(lineupFixture())
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1280 })
})
afterEach(() => cleanup())

describe('game list', () => {
  const games = [
    game({ id: 'g-past', opponent: 'Riverside Rockets', game_date: '2020-04-10', status: 'final', notes: JSON.stringify({ _score: { us: 7, them: 4 } }) }),
    game({ id: 'g-next', opponent: 'Eastside Tigers', status: 'lineup_ready' }),
    game({ id: 'g-later', opponent: 'Lakeview Lions', game_date: '2099-04-24' }),
  ]
  const renderList = () => render(
    <GamesDesktopLayout games={games} tournamentMap={{}} teamName="Review Hawks" inningsPerGame={6} firstUpcomingIdx={1} role="owner" />,
  )
  const desktop = () => document.querySelector('.games-desktop-layout') as HTMLElement

  it('labels earlier and upcoming games, and preselects the next game', async () => {
    renderList()
    const list = within(desktop())
    expect(list.getByText('Earlier')).toBeTruthy()
    expect(list.getByText('Upcoming')).toBeTruthy()
    const next = await waitFor(() => {
      const b = list.getByRole('button', { name: /^vs Eastside Tigers/ })
      expect(b.getAttribute('aria-pressed')).toBe('true')
      return b
    })
    expect(next.getAttribute('aria-label')).toMatch(/Ready$/)
    expect(list.getByRole('button', { name: /^vs Riverside Rockets.*final 7–4 \(W\)/ })).toBeTruthy()
    expect(list.getByRole('link', { name: 'Print lineup: vs Eastside Tigers' })).toBeTruthy()
  })

  it('choosing another game shows it in the card', async () => {
    renderList()
    const list = within(desktop())
    fireEvent.click(list.getByRole('button', { name: /^vs Lakeview Lions/ }))
    await list.findByRole('heading', { name: 'vs Lakeview Lions' })
    expect(list.getByRole('button', { name: /^vs Lakeview Lions/ }).getAttribute('aria-pressed')).toBe('true')
    expect(list.getByRole('button', { name: /^vs Eastside Tigers/ }).getAttribute('aria-pressed')).toBe('false')
  })
})

describe('selected-game card', () => {
  it('owner: status, innings progress, battery, and Edit Lineup as the primary action', async () => {
    render(<GamePreviewPanel game={game()} inningsPerGame={6} teamName="Review Hawks" role="owner" />)
    expect(screen.getByRole('heading', { name: 'vs Eastside Tigers' })).toBeTruthy()
    expect(screen.getByText('Scheduled')).toBeTruthy()
    expect(await screen.findByRole('img', { name: '1 of 6 innings set' })).toBeTruthy()  // fixture: 1st inning set
    expect(screen.getByRole('heading', { name: 'Pitchers' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Catchers' })).toBeTruthy()
    const badges = Array.from(document.querySelectorAll<HTMLElement>('[data-position]'))
    expect(badges.map(b => [b.dataset.position, b.textContent])).toEqual([['P', 'PInn 1'], ['C', 'CInn 1']])
    const primary = screen.getByRole('link', { name: /Edit Lineup/ })
    expect(primary.getAttribute('href')).toBe('/games/game-1/lineup/desktop')
    expect(primary.className).toContain('ui-btn-primary')
    fireEvent.click(screen.getByRole('button', { name: 'Edit details' }))
    expect(screen.getByRole('dialog', { name: 'Edit game' })).toBeTruthy()
  })

  it('view-only coach: View Lineup, no editing actions', async () => {
    render(<GamePreviewPanel game={game()} inningsPerGame={6} teamName="Review Hawks" role="viewer" />)
    await screen.findByRole('img', { name: '1 of 6 innings set' })
    expect(screen.getByRole('link', { name: /View Lineup/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Edit details' })).toBeNull()
    expect(screen.queryByText('Delete game')).toBeNull()
  })

  it('final game: a scoreboard with the away team on top and the result', async () => {
    const notes = JSON.stringify({ _score: { us: 7, them: 4 } })
    render(<GamePreviewPanel game={game({ status: 'final', notes })} inningsPerGame={6} teamName="Review Hawks" role="owner" />)
    const board = screen.getByRole('group', { name: 'Final score: Review Hawks 7, Eastside Tigers 4. Win.' })
    expect(board.textContent).toMatch(/^FinalWinReview Hawks7Eastside Tigers4$/)   // Away: we bat first, listed on top
    expect(screen.getAllByText('Final').length).toBe(2)                              // status pill + scoreboard
  })

  it('no lineup yet: says so, and offers Build Lineup', async () => {
    fake.current = createFakeSupabase({ games: [game()] })
    render(<GamePreviewPanel game={game()} inningsPerGame={6} role="editor" />)
    await screen.findByText('No lineup yet.')
    expect(screen.getByRole('link', { name: /Build Lineup/ })).toBeTruthy()
  })
})

describe('pitcher / catcher inning badges', () => {
  it('use the lineup builder’s existing P and C colors', () => {
    expect(POSITION_SWATCH).toEqual({ P: '#4B9CD3', C: '#E090B0' })
  })

  it('badge text is readable on both colors (WCAG AA), in either theme', () => {
    // The badge fill doesn't change with the theme, so one ink works for both.
    for (const fill of Object.values(POSITION_SWATCH)) {
      expect(contrastRatio(BADGE_INK, fill), fill).toBeGreaterThanOrEqual(4.5)
    }
  })

  it('a run of innings reads as one badge, e.g. “Inn 1–3”', async () => {
    const seed: any = lineupFixture()
    for (const slot of seed.lineup_slots) {
      if (slot.inning_positions[0] === 'P') slot.inning_positions = ['P', 'P', 'P', null, null, null]
    }
    fake.current = createFakeSupabase(seed)
    render(<GamePreviewPanel game={game()} inningsPerGame={6} teamName="Review Hawks" role="owner" />)
    await screen.findByRole('heading', { name: 'Pitchers' })
    const pitcher = document.querySelector('[data-position="P"]') as HTMLElement
    expect(pitcher.textContent).toBe('PInn 1–3')
    expect(pitcher.getAttribute('style')).toContain('--pos-color: #4B9CD3')
  })
})
