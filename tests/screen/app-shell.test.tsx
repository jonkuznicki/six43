// @vitest-environment jsdom
/**
 * Branded app shell: the global sidebar, phone bottom navigation and phone
 * header. Every existing route stays reachable, the current page is marked
 * for assistive tech, and the team switcher still changes team.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createFakeSupabase, installLocalStorage, type FakeSupabase } from './fakeSupabase'

installLocalStorage()

const fake: { current: FakeSupabase } = { current: null as any }
const nav = { pathname: '/roster', push: vi.fn() }
vi.mock('../../src/lib/supabase', () => ({ createClient: () => fake.current.client }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => nav.pathname,
}))

import Sidebar from '../../src/app/Sidebar'
import BottomNav from '../../src/app/BottomNav'
import AppHeader from '../../src/app/AppHeader'

const seed = (teams = 1) => ({
  teams: Array.from({ length: teams }, (_, i) => ({ id: `team-${i + 1}`, name: i ? 'Second Sox' : 'Review Hawks', is_active: true, created_at: `2026-01-0${i + 1}` })),
  seasons: [
    { id: 'season-1', team_id: 'team-1', name: 'Spring 2027', is_active: true, created_at: '2026-01-01' },
    { id: 'season-2', team_id: 'team-2', name: 'Fall 2027', is_active: true, created_at: '2026-01-01' },
  ],
})

beforeEach(() => { nav.pathname = '/roster'; nav.push.mockReset(); document.cookie = 'selected_team_id=; max-age=0' })
afterEach(() => cleanup())

describe('sidebar', () => {
  it('shows the approved wordmark, the team and season, and every existing route', async () => {
    fake.current = createFakeSupabase(seed())
    render(<Sidebar />)
    await screen.findByText('Review Hawks')
    expect(screen.getByText('Spring 2027')).toBeTruthy()
    expect(screen.getAllByRole('img', { name: 'Six43' }).length).toBeGreaterThan(0)

    const main = screen.getByRole('navigation', { name: 'Main' })
    const hrefs = within(main).getAllByRole('link').map(a => [a.textContent, a.getAttribute('href')])
    expect(hrefs).toEqual([
      ['Games', '/games'], ['Pitching', '/pitching'],
      ['Roster', '/roster'], ['Depth Chart', '/depth-chart'],
      ['Playing Time', '/fairness'],
    ])
    for (const [name, href] of [['Team Settings', '/settings'], ['Help & FAQ', '/help'], ['Back to six43.com', '/']]) {
      expect(screen.getByRole('link', { name }).getAttribute('href')).toBe(href)
    }
    expect(screen.getByText('Built for Baseball.')).toBeTruthy()
  })

  it('marks the current page, and groups links under Game day / Team / Stats', async () => {
    fake.current = createFakeSupabase(seed())
    render(<Sidebar />)
    await screen.findByText('Review Hawks')
    expect(screen.getByRole('link', { name: 'Roster' }).getAttribute('aria-current')).toBe('page')
    expect(screen.getByRole('link', { name: 'Games' }).getAttribute('aria-current')).toBeNull()
    const team = screen.getByRole('group', { name: 'Team' })
    expect(within(team).getAllByRole('link').map(a => a.textContent)).toEqual(['Roster', 'Depth Chart'])
  })

  it('one team: a plain label; several teams: the switcher changes team', async () => {
    fake.current = createFakeSupabase(seed(1))
    render(<Sidebar />)
    await screen.findByText('Review Hawks')
    expect(screen.queryByRole('combobox', { name: 'Switch team' })).toBeNull()
    cleanup()

    fake.current = createFakeSupabase(seed(2))
    render(<Sidebar />)
    const select = await screen.findByRole('combobox', { name: 'Switch team' })
    fireEvent.change(select, { target: { value: 'team-2' } })
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/games?teamId=team-2'))
    await screen.findByText('Fall 2027')
  })

  it('the theme switch is a labelled button', async () => {
    fake.current = createFakeSupabase(seed())
    render(<Sidebar />)
    await screen.findByText('Review Hawks')
    expect(screen.getByRole('button', { name: /Light mode|Dark mode/ })).toBeTruthy()
  })
})

describe('phone navigation', () => {
  it('bottom nav keeps its five tabs in order and marks the current one', () => {
    nav.pathname = '/pitching'
    render(<BottomNav />)
    const links = within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link')
    expect(links.map(a => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Games', '/games'], ['Pitching', '/pitching'], ['Time', '/fairness'], ['Roster', '/roster'], ['Positions', '/depth-chart'],
    ])
    expect(links[1].getAttribute('aria-current')).toBe('page')
    expect(links.filter(a => a.getAttribute('aria-current')).length).toBe(1)
  })

  it('header shows the wordmark and a labelled theme button', () => {
    nav.pathname = '/games'
    render(<AppHeader />)
    expect(screen.getAllByRole('img', { name: 'Six43' }).length).toBeGreaterThan(0)
    expect(screen.getByRole('button', { name: /Switch to (light|dark) mode/ })).toBeTruthy()
  })
})
