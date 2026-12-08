// @vitest-environment jsdom
/**
 * Lineup lock / view-only behaviour in the builders. The database enforces the
 * rules (tests/rls/l2-lineup-permissions.test.ts); these check that the
 * builders don't offer edits that would be refused, and that a refusal mid-
 * session offers a safe Reload instead of a Retry that can never succeed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { createFakeSupabase, installLocalStorage, lineupFixture, type FakeSupabase } from './fakeSupabase'

installLocalStorage()

const fake: { current: FakeSupabase } = { current: null as any }
const push = vi.fn()
vi.mock('../../src/lib/supabase', () => ({ createClient: () => fake.current.client }))
vi.mock('../../src/lib/shareLineup', () => ({ shareLineupPdf: vi.fn(), makeLineupFilename: () => 'lineup.pdf' }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/games/game-1/lineup',
}))
vi.mock('next/link', () => ({
  default: ({ href, children, ...rest }: any) => <a href={href} {...rest}>{children}</a>,
}))

import LineupBuilder from '../../src/app/games/[id]/lineup/page'
import DesktopLineupEditor from '../../src/app/games/[id]/lineup/desktop/page'
import { pageActions } from '../../src/lib/lineup/useLineupSaver'

const REFUSED = { code: '42501', message: 'This lineup is locked by the team owner, so this change wasn\'t saved.' }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const lineupWrites = () => fake.current.writes.filter(w => w.table === 'lineup_slots').length

/** Fixture as a given user: 'owner-1' is the team creator; others are members. */
function fixtureAs(opts: { locked?: boolean; member?: { read_only: boolean } }) {
  const seed: any = lineupFixture()
  seed.games[0].locked = !!opts.locked
  if (opts.member) seed.team_members = [{ team_id: 'team-1', user_id: 'coach-1', role: 'coach', read_only: opts.member.read_only }]
  return createFakeSupabase(seed, { userId: opts.member ? 'coach-1' : 'owner-1' })
}

const reload = vi.fn()
beforeEach(() => { push.mockReset(); reload.mockReset(); pageActions.reload = reload; localStorage.clear() })
afterEach(() => cleanup())

// ── Mobile ───────────────────────────────────────────────────────────────────
const tapCell = (name: string, inning: number) =>
  fireEvent.click(screen.getByRole('button', { name: new RegExp(`^${name}, inning ${inning}:`) }))

async function openMobile(f: FakeSupabase) {
  fake.current = f
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: 390 })
  render(<LineupBuilder params={{ id: 'game-1' }} />)
  await screen.findByText('vs Eastside Tigers')
}

describe('mobile builder: view-only and locked lineups', () => {
  it('view-only coach: VIEW ONLY badge, no editing controls, taps change nothing', async () => {
    await openMobile(fixtureAs({ member: { read_only: true } }))
    expect(screen.getByText('VIEW ONLY')).toBeTruthy()
    expect(screen.queryByText('▶ Play Game')).toBeNull()
    expect(screen.queryByText('☝ Pick')).toBeNull()
    expect(screen.queryByText('Clear')).toBeNull()
    expect(screen.queryByTitle('Remove from lineup')).toBeNull()
    expect(screen.queryByRole('combobox')).toBeNull()                 // status
    tapCell('Jake Morales', 2)
    expect(screen.queryByRole('button', { name: 'P' })).toBeNull()     // no position picker
    await wait(500)
    expect(lineupWrites()).toBe(0)
    // Still available: Print, Share, views, navigation
    expect(screen.getByText('🖨 Print')).toBeTruthy()
    expect(screen.getByText('‹ All games')).toBeTruthy()
  })

  it('editor on a locked lineup: 🔒 LOCKED badge and read-only grid', async () => {
    await openMobile(fixtureAs({ locked: true, member: { read_only: false } }))
    expect(screen.getByText('🔒 LOCKED')).toBeTruthy()
    tapCell('Jake Morales', 2)
    expect(screen.queryByRole('button', { name: 'P' })).toBeNull()
    await wait(500)
    expect(lineupWrites()).toBe(0)
  })

  it('owner on a locked lineup: edits as usual (no badge)', async () => {
    await openMobile(fixtureAs({ locked: true }))
    expect(screen.queryByText('🔒 LOCKED')).toBeNull()
    expect(screen.getByText('▶ Play Game')).toBeTruthy()
    tapCell('Jake Morales', 2)
    fireEvent.click(screen.getByRole('button', { name: 'P' }))
    await waitFor(() => expect(fake.current.db.lineup_slots[0].inning_positions[1]).toBe('P'), { timeout: 3000 })
  })

  it('editor on an unlocked lineup: unchanged (edits save)', async () => {
    await openMobile(fixtureAs({ member: { read_only: false } }))
    expect(screen.queryByText('VIEW ONLY')).toBeNull()
    tapCell('Jake Morales', 2)
    fireEvent.click(screen.getByRole('button', { name: 'P' }))
    await waitFor(() => expect(fake.current.db.lineup_slots[0].inning_positions[1]).toBe('P'), { timeout: 3000 })
  })

  it('a change refused by the database (e.g. locked meanwhile) offers Reload, not Retry', async () => {
    await openMobile(fixtureAs({ member: { read_only: false } }))
    fake.current.setWritesFail(REFUSED)
    tapCell('Jake Morales', 2)
    fireEvent.click(screen.getByRole('button', { name: 'P' }))
    await screen.findByText(/don’t have permission/i, undefined, { timeout: 3000 })
    expect(screen.queryByRole('button', { name: /^retry$/i })).toBeNull()
    const unloadBefore = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unloadBefore)
    expect(unloadBefore.defaultPrevented).toBe(true)                  // unsaved: warning still on
    fireEvent.click(screen.getByRole('button', { name: /reload lineup/i }))
    expect(reload).toHaveBeenCalledTimes(1)
    const unloadAfter = new Event('beforeunload', { cancelable: true })
    window.dispatchEvent(unloadAfter)
    expect(unloadAfter.defaultPrevented).toBe(false)                  // no "Leave site?" on our own reload
    const writes = lineupWrites()
    await wait(500)
    expect(lineupWrites()).toBe(writes)                               // refused edits are not re-sent
  })

  it('a refusal also blocks leaving, and Reload is the way out', async () => {
    await openMobile(fixtureAs({ member: { read_only: false } }))
    fake.current.setWritesFail(REFUSED)
    tapCell('Jake Morales', 2)
    fireEvent.click(screen.getByRole('button', { name: 'P' }))
    fireEvent.click(screen.getByText('‹ All games'))
    await screen.findByText(/still on this page/i, undefined, { timeout: 3000 })
    expect(push).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /reload lineup/i }))
    expect(reload).toHaveBeenCalledTimes(1)
  })

  it('network failures still offer Retry', async () => {
    await openMobile(fixtureAs({ member: { read_only: false } }))
    fake.current.setWritesFail(true)
    tapCell('Jake Morales', 2)
    fireEvent.click(screen.getByRole('button', { name: 'P' }))
    await screen.findByText(/wasn’t saved/i, undefined, { timeout: 3000 })
    expect(screen.getByRole('button', { name: /^retry$/i })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /reload lineup/i })).toBeNull()
  })
})

// ── Desktop ──────────────────────────────────────────────────────────────────
const cell = (si: number, ii: number) => document.querySelector(`[data-cell="${si}-${ii}"]`) as HTMLElement

async function openDesktop(f: FakeSupabase) {
  fake.current = f
  render(<DesktopLineupEditor params={{ id: 'game-1' }} />)
  await screen.findByText('vs Eastside Tigers')
  await waitFor(() => expect(cell(0, 1)).toBeTruthy())
}

describe('desktop builder', () => {
  it('Delete game is offered only to the owner (the database allows only owners)', async () => {
    const menuItems = () => {
      fireEvent.click(screen.getByRole('button', { name: 'More lineup actions' }))
      return screen.getAllByRole('menuitem').map(m => m.textContent)
    }
    await openDesktop(fixtureAs({}))
    expect(menuItems().some(t => t?.startsWith('Delete game'))).toBe(true)
    cleanup()
    await openDesktop(fixtureAs({ member: { read_only: false } }))
    expect(menuItems().some(t => t?.startsWith('Delete game'))).toBe(false)
    expect(screen.getByText('▶ Play Game')).toBeTruthy()             // editors keep game-day actions
  })

  it('view-only and locked states are unchanged (badge, no edits)', async () => {
    await openDesktop(fixtureAs({ member: { read_only: true } }))
    expect(screen.getByText('VIEW ONLY')).toBeTruthy()
    fireEvent.mouseDown(cell(0, 1), { button: 0 }); fireEvent.keyDown(window, { key: 'p' })
    await wait(700)
    expect(lineupWrites()).toBe(0)
    cleanup()
    await openDesktop(fixtureAs({ locked: true, member: { read_only: false } }))
    expect(screen.getByText('🔒 LOCKED')).toBeTruthy()
  })

  it('a change refused by the database offers Reload lineup, which discards and reloads', async () => {
    await openDesktop(fixtureAs({ member: { read_only: false } }))
    fake.current.setWritesFail(REFUSED)
    fireEvent.mouseDown(cell(0, 1), { button: 0 }); fireEvent.keyDown(window, { key: 'p' })
    await screen.findByText(/don’t have permission/i, undefined, { timeout: 3000 })
    expect(screen.queryByRole('button', { name: /^retry$/i })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: /reload lineup/i }))
    expect(reload).toHaveBeenCalledTimes(1)
  })
})
