/**
 * Who may edit this game's lineup, as shown in the builders.
 *
 * The DATABASE is what enforces these rules (supabase/migrations/094): view-only
 * coaches can't write games or lineups, and on a locked game only the owner can
 * change the lineup (other coaches may still record pitch counts). The builders
 * use this to hide editing controls so coaches aren't offered changes that would
 * be refused. Same logic the desktop builder has always used.
 */

export interface LineupAccess {
  /** Team creator, or an accepted member with role 'owner'. */
  isOwner: boolean
  /** True for view-only coaches, and for non-owners while the lineup is locked. */
  readOnly: boolean
  locked: boolean
  /** A view-only coach: no game or lineup writes at all, locked or not. */
  viewOnly: boolean
}

export const FULL_ACCESS: LineupAccess = { isOwner: false, readOnly: false, locked: false, viewOnly: false }

type Client = { auth: { getUser: () => Promise<{ data: { user: { id: string } | null } }> }; from: (t: string) => any }

/**
 * @param game a games row loaded with `season:seasons(team_id, team:teams(user_id))`
 *             (other selected fields are ignored) and `locked`.
 */
export async function loadLineupAccess(client: Client, game: any): Promise<LineupAccess> {
  const teamId = game?.season?.team_id
  const locked = !!game?.locked
  const { data: { user } } = await client.auth.getUser()
  if (!user || !teamId) return { isOwner: false, readOnly: false, locked, viewOnly: false }

  const { data: membership } = await client
    .from('team_members')
    .select('read_only, role')
    .eq('team_id', teamId)
    .eq('user_id', user.id)
    .maybeSingle()

  const isOwner = game?.season?.team?.user_id === user.id || membership?.role === 'owner'
  const viewOnly = !isOwner && !!membership?.read_only
  const readOnly = viewOnly || (locked && !isOwner)
  return { isOwner, readOnly, locked, viewOnly }
}

/** The badge the builders show next to the date when editing is off. */
export function accessBadge(a: LineupAccess): string | null {
  if (!a.readOnly) return null
  return a.locked && !a.isOwner ? '🔒 LOCKED' : 'VIEW ONLY'
}
