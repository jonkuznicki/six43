import { describe, expect, it } from 'vitest'
import { accessBadge, loadLineupAccess } from '../permissions'
import { describeWriteError, isPermissionError } from '../persist'
import { createSaveQueue } from '../saveQueue'

function client(userId: string | null, membership: { read_only?: boolean; role?: string } | null) {
  return {
    auth: { getUser: async () => ({ data: { user: userId ? { id: userId } : null } }) },
    from: () => {
      const q: any = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: membership }) }
      return q
    },
  }
}
const game = (locked: boolean) => ({ locked, season: { team_id: 'team-1', team: { user_id: 'creator' } } })

describe('loadLineupAccess (same rules as the database, migration 094)', () => {
  it('team creator: owner, can edit even when locked', async () => {
    expect(await loadLineupAccess(client('creator', null), game(true))).toEqual({ isOwner: true, readOnly: false, locked: true, viewOnly: false })
  })
  it('member with role owner: owner', async () => {
    expect(await loadLineupAccess(client('u', { role: 'owner', read_only: false }), game(true))).toEqual({ isOwner: true, readOnly: false, locked: true, viewOnly: false })
  })
  it('editor: can edit an unlocked lineup, not a locked one', async () => {
    expect(await loadLineupAccess(client('u', { role: 'coach', read_only: false }), game(false))).toEqual({ isOwner: false, readOnly: false, locked: false, viewOnly: false })
    expect(await loadLineupAccess(client('u', { role: 'coach', read_only: false }), game(true))).toEqual({ isOwner: false, readOnly: true, locked: true, viewOnly: false })
  })
  it('view-only coach: never edits', async () => {
    expect(await loadLineupAccess(client('u', { role: 'coach', read_only: true }), game(false))).toEqual({ isOwner: false, readOnly: true, locked: false, viewOnly: true })
  })
  it('badge text matches desktop', () => {
    expect(accessBadge({ isOwner: false, readOnly: true, locked: true, viewOnly: false })).toBe('🔒 LOCKED')
    expect(accessBadge({ isOwner: false, readOnly: true, locked: false, viewOnly: true })).toBe('VIEW ONLY')
    expect(accessBadge({ isOwner: true, readOnly: false, locked: true, viewOnly: false })).toBeNull()
  })
})

describe('permission errors', () => {
  it('recognises database refusals (42501, RLS, lock/view-only messages) but not network errors', () => {
    expect(isPermissionError({ code: '42501', message: 'This lineup is locked by the team owner' })).toBe(true)
    expect(isPermissionError({ message: 'new row violates row-level security policy' })).toBe(true)
    expect(isPermissionError({ message: 'Failed to fetch', code: '' })).toBe(false)
    expect(isPermissionError(null)).toBe(false)
    expect(describeWriteError({ code: '42501', message: 'x' })).toMatch(/Reload/)
    expect(describeWriteError({ message: 'Failed to fetch' })).toMatch(/connection/)
  })
})

describe('save queue discard (before Reload)', () => {
  it('drops pending rows and the error, and writes nothing more', async () => {
    const writes: string[][] = []
    const q = createSaveQueue<string, { message: string }>({
      snapshot: ids => ids,
      write: async rows => { writes.push(rows); return { error: { message: 'refused' } } },
      delayMs: 10,
    })
    q.markDirty(['a'])
    expect(await q.flush()).toBe(false)
    expect(q.getState().status).toBe('error')
    q.markDirty(['b'])
    q.discard()
    expect(q.getState()).toEqual({ status: 'saved', error: null, pendingCount: 0 })
    expect(q.hasPending()).toBe(false)
    await new Promise(r => setTimeout(r, 40))
    expect(writes).toEqual([['a']])
  })
})
