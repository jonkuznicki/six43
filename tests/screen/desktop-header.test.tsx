// @vitest-environment jsdom
/**
 * Desktop lineup builder: header, toolbar and ⋯ menu. Checks that each coach
 * sees only the controls the database allows, that every action still writes
 * (or reports a refusal), and that menus and dialogs don't leak key presses
 * into the grid's position shortcuts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createFakeSupabase, installLocalStorage, lineupFixture, type FakeSupabase } from './fakeSupabase'

installLocalStorage()

const fake: { current: FakeSupabase } = { current: null as any }
const push = vi.fn()
vi.mock('../../src/lib/supabase', () => ({ createClient: () => fake.current.client }))
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), refresh: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/games/game-1/lineup/desktop',
}))

import DesktopLineupEditor from '../../src/app/games/[id]/lineup/desktop/page'

const REFUSED = { code: '42501', message: 'Only the team owner can delete a game.' }
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const cell = (si: number, ii: number) => document.querySelector(`[data-cell="${si}-${ii}"]`) as HTMLElement
const writesTo = (table: string) => fake.current.writes.filter(w => w.table === table)
const gameRow = () => fake.current.db.games[0]

function fixtureAs(opts: { locked?: boolean; member?: { read_only: boolean }; status?: string } = {}) {
  const seed: any = lineupFixture()
  seed.games[0].locked = !!opts.locked
  if (opts.status) seed.games[0].status = opts.status
  if (opts.member) seed.team_members = [{ team_id: 'team-1', user_id: 'coach-1', role: 'coach', read_only: opts.member.read_only }]
  return createFakeSupabase(seed, { userId: opts.member ? 'coach-1' : 'owner-1' })
}

async function open(f: FakeSupabase = fixtureAs()) {
  fake.current = f
  render(<DesktopLineupEditor params={{ id: 'game-1' }} />)
  await screen.findByText('vs Eastside Tigers')
  await waitFor(() => expect(cell(0, 0)).toBeTruthy())
}

const moreButton = () => screen.queryByRole('button', { name: 'More lineup actions' })
function openMenu() {
  fireEvent.click(moreButton()!)
  return screen.getByRole('menu', { name: 'More lineup actions' })
}
const menuLabels = () => within(openMenu()).getAllByRole('menuitem').map(m => m.querySelector('span')?.textContent)
const chooseMenuItem = (name: RegExp) => fireEvent.click(within(openMenu()).getByRole('menuitem', { name }))

beforeEach(() => { push.mockReset(); localStorage.clear() })
afterEach(() => cleanup())

describe('who sees which controls', () => {
  it('owner: full menu, undo/redo, status control, innings stepper, Play Game', async () => {
    await open()
    expect(menuLabels()).toEqual([
      'Copy from another game…', 'Clear lineup…', 'Switch to Away',
      'Edit game details…', 'Lock lineup', 'Delete game…',
    ])
    expect(screen.getByRole('button', { name: 'Undo' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Redo' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Game status' })).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Innings' })).toBeTruthy()
    expect(screen.getByText('▶ Play Game')).toBeTruthy()
    expect(screen.getByText('Print')).toBeTruthy()
  })

  it('editor: lineup and game-day actions, but no edit details, lock or delete', async () => {
    await open(fixtureAs({ member: { read_only: false } }))
    expect(menuLabels()).toEqual(['Copy from another game…', 'Clear lineup…', 'Switch to Away'])
    expect(screen.getByText('▶ Play Game')).toBeTruthy()
  })

  it('view-only: no menu, undo, status control, innings stepper or Play Game; Print and views stay', async () => {
    await open(fixtureAs({ member: { read_only: true } }))
    expect(moreButton()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Game status' })).toBeNull()
    expect(screen.getByText('Scheduled')).toBeTruthy()                 // status shown, not editable
    expect(screen.queryByRole('group', { name: 'Innings' })).toBeNull()
    expect(screen.getByText('6 innings')).toBeTruthy()
    expect(screen.queryByText('▶ Play Game')).toBeNull()
    expect(screen.getByText('Print')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Field' })).toBeTruthy()
    expect(screen.getByText('VIEW ONLY')).toBeTruthy()
  })

  it('editor on a locked lineup: 🔒 LOCKED and the same read-only header', async () => {
    await open(fixtureAs({ locked: true, member: { read_only: false } }))
    expect(screen.getByText('🔒 LOCKED')).toBeTruthy()
    expect(moreButton()).toBeNull()
    expect(screen.queryByRole('combobox', { name: 'Game status' })).toBeNull()
  })

  it('owner of a locked lineup can still edit and sees that staff are locked out', async () => {
    await open(fixtureAs({ locked: true }))
    expect(screen.getByText('🔒 Locked for staff')).toBeTruthy()
    expect(menuLabels()).toContain('Unlock lineup')
  })
})

describe('header actions', () => {
  it('the status control saves the new status', async () => {
    await open()
    fireEvent.change(screen.getByRole('combobox', { name: 'Game status' }), { target: { value: 'lineup_ready' } })
    await waitFor(() => expect(gameRow().status).toBe('lineup_ready'))
  })

  it('a refused status change is reported and rolled back on screen', async () => {
    await open()
    fake.current.setWritesFail({ code: '42501', message: 'new row violates row-level security policy' })
    const status = screen.getByRole('combobox', { name: 'Game status' }) as HTMLSelectElement
    fireEvent.change(status, { target: { value: 'final' } })
    await screen.findByText(/don’t have permission to make this change/i)
    expect(status.value).toBe('scheduled')
    expect(gameRow().status).toBe('scheduled')
  })

  it('innings stepper saves and the progress summary follows', async () => {
    await open()
    expect(screen.getByText(/1 of 6 innings set/)).toBeTruthy()          // fixture: only the 1st is set
    fireEvent.click(screen.getByRole('button', { name: 'More innings' }))
    await waitFor(() => expect(gameRow().innings_played).toBe(7))
    expect(screen.getByText(/1 of 7 innings set/)).toBeTruthy()
  })

  it('Undo in the header undoes the last grid edit', async () => {
    await open()
    fireEvent.mouseDown(cell(0, 1), { button: 0 }); fireEvent.keyDown(window, { key: 'p' })
    expect(cell(0, 1).textContent).toContain('P')
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(cell(0, 1).textContent).not.toContain('P')
  })

  it('shows Saving… then Saved after an edit, and nothing before the first edit', async () => {
    await open()
    expect(screen.queryByText('Saved')).toBeNull()
    fireEvent.mouseDown(cell(0, 1), { button: 0 }); fireEvent.keyDown(window, { key: 'p' })
    await screen.findByText('Saving…')
    await screen.findByText('Saved', undefined, { timeout: 3000 })
  })
})

describe('⋯ menu actions', () => {
  it('Switch to Away saves the location and updates the header', async () => {
    await open()
    chooseMenuItem(/Switch to Away/)
    await waitFor(() => expect(gameRow().location).toBe('Away'))
    expect(screen.getByText(/· Away/)).toBeTruthy()
  })

  it('Lock lineup saves the lock and shows it', async () => {
    await open()
    chooseMenuItem(/^Lock lineup/)
    await waitFor(() => expect(gameRow().locked).toBe(true))
    expect(screen.getByText('🔒 Locked for staff')).toBeTruthy()
  })

  it('Clear lineup asks first; Cancel changes nothing, confirming clears and saves', async () => {
    await open()
    chooseMenuItem(/Clear lineup/)
    const dialog = screen.getByRole('alertdialog', { name: 'Clear the lineup?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    await wait(600)
    expect(writesTo('lineup_slots')).toHaveLength(0)

    chooseMenuItem(/Clear lineup/)
    fireEvent.click(screen.getByRole('button', { name: 'Yes, clear' }))
    await waitFor(() => expect(fake.current.db.lineup_slots.every(s => s.inning_positions.every((p: any) => p === null))).toBe(true), { timeout: 3000 })
  })

  it('Delete game asks first, deletes, then returns to Games', async () => {
    await open()
    chooseMenuItem(/Delete game/)
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this game?' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete game' }))
    await waitFor(() => expect(push).toHaveBeenCalledWith('/games'))
    expect(fake.current.db.games).toHaveLength(0)
  })

  it('a refused delete stays on the page and explains why', async () => {
    await open()
    fake.current.setWritesFail(REFUSED)
    chooseMenuItem(/Delete game/)
    fireEvent.click(screen.getByRole('button', { name: 'Delete game' }))
    const dialog = screen.getByRole('alertdialog')
    await within(dialog).findByText('Only the team owner can delete a game.')
    expect(push).not.toHaveBeenCalled()
  })

  it('Edit game details opens the editor and the header shows the saved opponent', async () => {
    await open()
    chooseMenuItem(/Edit game details/)
    const editor = screen.getByRole('dialog', { name: 'Edit game' })
    const opponent = within(editor).getByDisplayValue('Eastside Tigers')
    fireEvent.change(opponent, { target: { value: 'Northside Owls' } })
    fireEvent.click(within(editor).getByRole('button', { name: /^Save/ }))
    await screen.findByText('vs Northside Owls')
    expect(screen.queryByRole('dialog', { name: 'Edit game' })).toBeNull()
  })
})

describe('keyboard', () => {
  it('position keys pressed in the open menu do not edit the grid; Escape closes it', async () => {
    await open()
    fireEvent.mouseDown(cell(0, 1), { button: 0 })                    // a cell is selected
    const menu = openMenu()
    const first = within(menu).getAllByRole('menuitem')[0]
    await waitFor(() => expect(document.activeElement).toBe(first))
    fireEvent.keyDown(first, { key: 'p' })
    fireEvent.keyDown(first, { key: 'ArrowDown' })
    expect(document.activeElement).toBe(within(menu).getAllByRole('menuitem')[1])
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(document.activeElement).toBe(moreButton())
    await wait(600)
    expect(writesTo('lineup_slots')).toHaveLength(0)
    expect(cell(0, 1).textContent).not.toContain('P')
  })

  it('Escape in a confirmation dialog cancels it without clearing the selection’s cell', async () => {
    await open()
    chooseMenuItem(/Clear lineup/)
    const dialog = screen.getByRole('alertdialog')
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
    fireEvent.keyDown(dialog, { key: 'Escape' })
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(fake.current.db.lineup_slots[0].inning_positions[0]).toBe('P')
  })
})
