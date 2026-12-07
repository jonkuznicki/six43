import { describe, expect, it } from 'vitest'
import { canDeleteGame, canDeleteSeason, canEditGames, describeChangeError, resolveTeamRole, type MembershipRow } from '../teamAccess'

const CREATOR = 'creator'
const ME = 'me'
const m = (over: Partial<MembershipRow> = {}): MembershipRow =>
  ({ role: 'coach', read_only: false, accepted_at: '2026-01-01', owner_user_id: CREATOR, ...over })

describe('resolveTeamRole (mirrors team_access_role, migration 094)', () => {
  it('the team creator is the owner', () => {
    expect(resolveTeamRole(CREATOR, CREATOR, [])).toBe('owner')
  })
  it('accepted coach → editor; view-only → viewer; role owner → owner', () => {
    expect(resolveTeamRole(ME, CREATOR, [m()])).toBe('editor')
    expect(resolveTeamRole(ME, CREATOR, [m({ read_only: true })])).toBe('viewer')
    expect(resolveTeamRole(ME, CREATOR, [m({ role: 'owner', read_only: true })])).toBe('owner')
  })
  it('ignores pending invites and memberships not issued by the creator', () => {
    expect(resolveTeamRole(ME, CREATOR, [m({ accepted_at: null })])).toBeNull()
    expect(resolveTeamRole(ME, CREATOR, [m({ owner_user_id: ME, role: 'owner' })])).toBeNull()
  })
  it('picks the strongest of several valid memberships', () => {
    expect(resolveTeamRole(ME, CREATOR, [m({ read_only: true }), m()])).toBe('editor')
  })
  it('signed out or unknown team → no role', () => {
    expect(resolveTeamRole(null, CREATOR, [m()])).toBeNull()
    expect(resolveTeamRole(ME, null, [m()])).toBeNull()
  })
})

describe('capabilities', () => {
  it('games: owners and editors edit; viewers do not', () => {
    expect([canEditGames('owner'), canEditGames('editor'), canEditGames('viewer'), canEditGames(null)]).toEqual([true, true, false, false])
  })
  it('deleting a game: owners always, editors only placeholders', () => {
    expect(canDeleteGame('owner', { is_placeholder: false })).toBe(true)
    expect(canDeleteGame('editor', { is_placeholder: false })).toBe(false)
    expect(canDeleteGame('editor', { is_placeholder: true })).toBe(true)
    expect(canDeleteGame('viewer', { is_placeholder: true })).toBe(false)
  })
  it('deleting a season: owners only', () => {
    expect([canDeleteSeason('owner'), canDeleteSeason('editor'), canDeleteSeason('viewer')]).toEqual([true, false, false])
  })
})

describe('describeChangeError', () => {
  it('shows the database’s own refusal message', () => {
    expect(describeChangeError({ code: '42501', message: 'Only the team owner can delete a season.' }))
      .toBe('Only the team owner can delete a season.')
  })
  it('replaces raw policy and privilege errors with a plain message', () => {
    expect(describeChangeError({ code: '42501', message: 'new row violates row-level security policy for table "games"' }))
      .toBe('You don’t have permission to make this change.')
    expect(describeChangeError({ code: '42501', message: 'permission denied for function swap_tournament_placeholder' }))
      .toBe('You don’t have permission to make this change.')
  })
  it('network and other failures suggest trying again', () => {
    expect(describeChangeError({ message: 'Failed to fetch' }, 'The game')).toBe('The game wasn’t saved. Check your connection and try again.')
  })
  it('no error → empty', () => { expect(describeChangeError(null)).toBe('') })
})
