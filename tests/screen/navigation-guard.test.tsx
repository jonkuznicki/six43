// @vitest-environment jsdom
/**
 * Pending-save protection for navigation OUTSIDE the builders' own buttons:
 * the real game sidebar (games/[id]/layout.tsx) around the desktop builder and
 * the real phone bottom navigation (BottomNav.tsx) with the mobile builder.
 *
 * next/link is replaced by a stand-in that behaves like Next's <Link>: it runs
 * the caller's onClick, then — unless the event was already handled, a
 * modifier key is held, or the link has a target — prevents the browser's
 * default and calls router.push. That is exactly the client-side navigation
 * the guard must hold back while saves are pending.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createFakeSupabase, installLocalStorage, lineupFixture, type FakeSupabase } from './fakeSupabase'

installLocalStorage()

const nav = vi.hoisted(() => ({ push: vi.fn(), pathname: '/games/game-1/lineup/desktop' }))
const fake: { current: FakeSupabase } = { current: null as any }

vi.mock('../../src/lib/supabase', () => ({ createClient: () => fake.current.client }))
vi.mock('../../src/lib/shareLineup', () => ({ shareLineupPdf: vi.fn(), makeLineupFilename: () => 'lineup.pdf' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: nav.push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => nav.pathname,
}))
vi.mock('next/link', () => ({
  default: ({ href, onClick, children, target, ...rest }: any) => (
    <a href={href} target={target} {...rest} onClick={(e: any) => {
      onClick?.(e)
      if (e.defaultPrevented) return
      if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
      if (target && target !== '_self') return
      e.preventDefault()
      nav.push(href)
    }}>{children}</a>
  ),
}))

import GameLayout from '../../src/app/games/[id]/layout'
import DesktopLineupEditor from '../../src/app/games/[id]/lineup/desktop/page'
import LineupBuilder from '../../src/app/games/[id]/lineup/page'
import BottomNav from '../../src/app/BottomNav'

const saved = (slotId: string, inning: number) =>
  fake.current.db.lineup_slots.find(s => s.id === slotId)!.inning_positions[inning]
const lineupWrites = () => fake.current.writes.filter(w => w.table === 'lineup_slots').length
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))

// Records what was saved at the moment navigation happened.
function recordAtNavigation(read: () => unknown) {
  const at: { value: unknown } = { value: 'not navigated' }
  nav.push.mockImplementation(() => { at.value = read() })
  return at
}

beforeEach(() => { nav.push.mockReset(); localStorage.clear() })
afterEach(() => cleanup())

// ── Desktop + game sidebar ───────────────────────────────────────────────────

const cell = (si: number, ii: number) => document.querySelector(`[data-cell="${si}-${ii}"]`) as HTMLElement
const editDesktop = () => {             // Jake → P in the 2nd (save is debounced 500 ms)
  fireEvent.mouseDown(cell(0, 1), { button: 0 })
  fireEvent.keyDown(window, { key: 'p' })
}
const sidebarLink = (name: RegExp) =>
  screen.getAllByRole('link', { name }).find(a => a.closest('aside'))!

async function openDesktop() {
  nav.pathname = '/games/game-1/lineup/desktop'
  fake.current = createFakeSupabase(lineupFixture())
  const utils = render(
    <GameLayout params={{ id: 'game-1' }}>
      <DesktopLineupEditor params={{ id: 'game-1' }} />
    </GameLayout>,
  )
  // (the opponent name also appears in the sidebar's game list, so wait for the grid)
  await waitFor(() => expect(cell(0, 1)).toBeTruthy(), { timeout: 3000 })
  await waitFor(() => expect(sidebarLink(/Pitching/)).toBeTruthy())
  return utils
}

describe('desktop: game sidebar links wait for pending saves', () => {
  it('a sidebar tab click waits for the pending save, then navigates', async () => {
    await openDesktop()
    const at = recordAtNavigation(() => saved('slot-0', 1))
    editDesktop()
    fireEvent.click(sidebarLink(/Pitching/))      // well inside the save delay
    expect(nav.push).not.toHaveBeenCalled()       // held
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/pitching'), { timeout: 3000 })
    expect(nav.push).toHaveBeenCalledTimes(1)
    expect(at.value).toBe('P')                    // saved BEFORE navigating
  })

  it('the Settings link (sidebar footer) is held the same way', async () => {
    await openDesktop()
    editDesktop()
    fireEvent.click(sidebarLink(/Settings/))
    expect(nav.push).not.toHaveBeenCalled()
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/settings'), { timeout: 3000 })
  })

  it('unsaved game notes are saved before a sidebar link navigates', async () => {
    await openDesktop()
    const at = recordAtNavigation(() => fake.current.db.games[0].notes)
    const notes = document.querySelector('textarea') as HTMLTextAreaElement
    fireEvent.change(notes, { target: { value: 'Bring extra catcher gear' } })
    fireEvent.click(sidebarLink(/Roster/))        // inside the 800 ms notes delay
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/roster'), { timeout: 3000 })
    expect(String(at.value)).toContain('Bring extra catcher gear')
  })

  it('a failed save keeps the coach on the page with the not-saved message and Retry', async () => {
    await openDesktop()
    fake.current.setWritesFail(true)
    editDesktop()
    fireEvent.click(sidebarLink(/Pitching/))
    await screen.findByText(/still on this page/i, undefined, { timeout: 3000 })
    expect(nav.push).not.toHaveBeenCalled()
    expect(screen.getAllByRole('button', { name: /retry/i }).length).toBeGreaterThan(0)
    // Retry after the connection returns saves the change; the next click then navigates
    fake.current.setWritesFail(false)
    fireEvent.click(screen.getAllByRole('button', { name: /retry/i })[0])
    await waitFor(() => expect(saved('slot-0', 1)).toBe('P'), { timeout: 3000 })
    fireEvent.click(sidebarLink(/Pitching/))
    expect(nav.push).toHaveBeenCalledWith('/pitching')
  })

  it('with nothing pending, sidebar links navigate immediately (unchanged behaviour)', async () => {
    await openDesktop()
    fireEvent.click(sidebarLink(/Pitching/))
    expect(nav.push).toHaveBeenCalledWith('/pitching')
    expect(lineupWrites()).toBe(0)
  })

  it('repeated clicks while saving navigate only once', async () => {
    await openDesktop()
    editDesktop()
    fireEvent.click(sidebarLink(/Pitching/))
    fireEvent.click(sidebarLink(/Pitching/))
    fireEvent.click(sidebarLink(/Roster/))
    await waitFor(() => expect(nav.push).toHaveBeenCalledTimes(1), { timeout: 3000 })
    await wait(600)
    expect(nav.push).toHaveBeenCalledTimes(1)
    expect(nav.push).toHaveBeenCalledWith('/pitching')
  })

  it('modifier-key clicks are left to the browser (new tab) and the save still completes', async () => {
    await openDesktop()
    editDesktop()
    for (const mod of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }]) {
      const notCancelled = fireEvent.click(sidebarLink(/Pitching/), mod)
      expect(notCancelled).toBe(true)              // the guard did not touch the event
    }
    expect(nav.push).not.toHaveBeenCalled()        // Link leaves modified clicks to the browser
    await waitFor(() => expect(saved('slot-0', 1)).toBe('P'), { timeout: 3000 })
  })

  it('Print (opens a new tab) is not held, and still starts a save', async () => {
    await openDesktop()
    editDesktop()
    const print = screen.getByText(/Print/).closest('a')!
    expect(print.getAttribute('target')).toBe('_blank')
    const notCancelled = fireEvent.click(print)
    expect(notCancelled).toBe(true)                // browser opens the tab as before
    expect(nav.push).not.toHaveBeenCalled()
    await waitFor(() => expect(saved('slot-0', 1)).toBe('P'), { timeout: 3000 })
  })

  it("the builder's own “‹ Games” still uses its own handler (one navigation, after saving)", async () => {
    await openDesktop()
    const at = recordAtNavigation(() => saved('slot-0', 1))
    editDesktop()
    fireEvent.click(screen.getByRole('link', { name: 'Back to Games' }))
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/games'), { timeout: 3000 })
    await wait(300)
    expect(nav.push).toHaveBeenCalledTimes(1)
    expect(at.value).toBe('P')
  })

  it('Play Game still saves the lineup, then the status, then opens the in-game view', async () => {
    await openDesktop()
    const at = recordAtNavigation(() => ({ status: fake.current.db.games[0].status, pos: saved('slot-0', 1) }))
    editDesktop()
    fireEvent.click(screen.getAllByText('▶ Play Game')[0])
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/games/game-1/in-game'), { timeout: 3000 })
    expect(nav.push).toHaveBeenCalledTimes(1)
    expect(at.value).toEqual({ status: 'in_progress', pos: 'P' })
  })
})

// ── Mobile + bottom navigation ───────────────────────────────────────────────

const tapCell = (name: string, inning: number) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}, inning ${inning}:`) }))
const editMobile = () => {              // Jake → P in the 2nd (save is debounced 300 ms)
  tapCell('Jake Morales', 2)
  fireEvent.click(screen.getByRole('button', { name: 'P' }))
}
const bottomLink = (name: RegExp) =>
  screen.getAllByRole('link', { name }).find(a => a.closest('nav'))!

async function openMobile() {
  nav.pathname = '/games/game-1/lineup'
  fake.current = createFakeSupabase(lineupFixture())
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
  render(<><LineupBuilder params={{ id: 'game-1' }} /><BottomNav /></>)
  await screen.findByText('vs Eastside Tigers')
}

describe('mobile: bottom navigation waits for pending saves', () => {
  it('a bottom-nav tap waits for the pending save, then navigates', async () => {
    await openMobile()
    const at = recordAtNavigation(() => saved('slot-0', 1))
    editMobile()
    fireEvent.click(bottomLink(/Pitching/))
    expect(nav.push).not.toHaveBeenCalled()
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/pitching'), { timeout: 3000 })
    expect(nav.push).toHaveBeenCalledTimes(1)
    expect(at.value).toBe('P')
  })

  it('a failed save keeps the coach on the page', async () => {
    await openMobile()
    fake.current.setWritesFail(true)
    editMobile()
    fireEvent.click(bottomLink(/Roster/))
    await screen.findByText(/still on this page/i, undefined, { timeout: 3000 })
    expect(nav.push).not.toHaveBeenCalled()
  })

  it('with nothing pending, bottom-nav taps navigate immediately', async () => {
    await openMobile()
    fireEvent.click(bottomLink(/Roster/))
    expect(nav.push).toHaveBeenCalledWith('/roster')
  })

  it('“All games” and Play Game keep their own handlers (one navigation each)', async () => {
    await openMobile()
    editMobile()
    fireEvent.click(screen.getByText('‹ All games'))
    await waitFor(() => expect(nav.push).toHaveBeenCalledWith('/games'), { timeout: 3000 })
    await wait(300)
    expect(nav.push).toHaveBeenCalledTimes(1)
  })
})

// ── Browser Back / Forward and page unload (documented limitation) ───────────

describe('browser Back/Forward and closing the tab', () => {
  it('Back/Forward is not intercepted (no supported App Router hook) — the guard ignores popstate', async () => {
    await openDesktop()
    editDesktop()
    window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
    expect(nav.push).not.toHaveBeenCalled()
    await waitFor(() => expect(saved('slot-0', 1)).toBe('P'), { timeout: 3000 })
  })

  it('Back/Forward unmounts the builder: the pending save is still sent and completes', async () => {
    const { unmount } = await openDesktop()
    editDesktop()
    unmount()                                       // what an App Router history navigation does
    await waitFor(() => expect(saved('slot-0', 1)).toBe('P'), { timeout: 3000 })
  })

  it('LIMITATION: if that save fails after Back/Forward, the change is lost without a message', async () => {
    const { unmount } = await openDesktop()
    fake.current.setWritesFail(true)
    editDesktop()
    unmount()
    await wait(800)
    expect(saved('slot-0', 1)).toBeNull()           // documented residual risk
  })

  it('closing or reloading the tab with unsaved changes shows the browser warning', async () => {
    await openDesktop()
    editDesktop()
    const unload = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unload)
    expect(unload.defaultPrevented).toBe(true)
    await waitFor(() => expect(saved('slot-0', 1)).toBe('P'), { timeout: 3000 })
    await wait(50)
    const after = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(after)
    expect(after.defaultPrevented).toBe(false)      // no warning once everything is saved
  })
})
