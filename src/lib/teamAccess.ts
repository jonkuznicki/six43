/**
 * The signed-in coach's role on a team, as the DATABASE sees it.
 *
 * Mirrors public.team_access_role (supabase/migrations/094), which the
 * database uses to refuse writes: screens use this to hide or disable
 * controls the database would refuse, so coaches aren't offered changes that
 * can't be saved. The database stays the authority: every write must still
 * handle a refusal (see describeChangeError).
 *
 *   owner  — the team's creator, or an accepted member with role 'owner'
 *   editor — an accepted member who isn't view-only
 *   viewer — an accepted, view-only member
 * Memberships count only when issued by the team's creator.
 */
import { isPermissionError, type WriteError } from './lineup/persist'

export type TeamRole = 'owner' | 'editor' | 'viewer'

export interface MembershipRow {
  role: string | null
  read_only: boolean | null
  accepted_at: string | null
  owner_user_id: string | null
}

export function resolveTeamRole(
  userId: string | null | undefined,
  teamCreatorId: string | null | undefined,
  memberships: MembershipRow[],
): TeamRole | null {
  if (!userId) return null
  if (teamCreatorId && teamCreatorId === userId) return 'owner'
  const valid = memberships.filter(m => m.accepted_at && teamCreatorId && m.owner_user_id === teamCreatorId)
  if (valid.some(m => m.role === 'owner')) return 'owner'
  if (valid.some(m => !m.read_only)) return 'editor'
  return valid.length ? 'viewer' : null
}

type Client = {
  auth: { getUser: () => Promise<{ data: { user: { id: string } | null } }> }
  from: (t: string) => any
}

/** Loads the signed-in user's role on a team (null when signed out or not on the team). */
export async function loadTeamRole(client: Client, teamId: string | null | undefined): Promise<TeamRole | null> {
  if (!teamId) return null
  const { data: { user } } = await client.auth.getUser()
  if (!user) return null
  const [{ data: team }, { data: memberships }] = await Promise.all([
    client.from('teams').select('user_id').eq('id', teamId).maybeSingle(),
    client.from('team_members').select('role, read_only, accepted_at, owner_user_id').eq('team_id', teamId).eq('user_id', user.id),
  ])
  return resolveTeamRole(user.id, team?.user_id, memberships ?? [])
}

/** Create games and edit game details. */
export const canEditGames = (role: TeamRole | null) => role === 'owner' || role === 'editor'

/** Delete a game: owners always; editors only tournament placeholders (the swap flow). */
export const canDeleteGame = (role: TeamRole | null, game: { is_placeholder?: boolean | null } | null | undefined) =>
  role === 'owner' || (role === 'editor' && !!game?.is_placeholder)

/** Delete a season (removes every game and lineup in it). */
export const canDeleteSeason = (role: TeamRole | null) => role === 'owner'

/**
 * Plain-language message for a refused or failed write. The database's own
 * refusal messages (migration 094) are already written for coaches, so they're
 * shown as they are; anything else gets a generic message.
 */
export function describeChangeError(err: WriteError | { message: string; code?: string } | null | undefined, what = 'This change'): string {
  if (!err) return ''
  if (isPermissionError(err)) {
    const msg = err.message ?? ''
    // Raw Postgres policy/privilege errors aren't meant for coaches.
    if (!msg || /row-level security|^permission denied/i.test(msg)) return 'You don’t have permission to make this change.'
    return msg
  }
  return `${what} wasn’t saved. Check your connection and try again.`
}
