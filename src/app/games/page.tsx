import { createServerClient } from '../../lib/supabase-server'
import { redirect } from 'next/navigation'
import { cookies } from 'next/headers'
import Link from 'next/link'
import TeamSelect from './TeamSelect'
import GamesDesktopLayout from './GamesDesktopLayout'
import SyncPanel from './SyncPanel'
import { canEditGames, loadTeamRole } from '../../lib/teamAccess'
import { parseScore, gameResult } from '../../lib/parseScore'
import { formatTime } from '../../lib/formatTime'
import { DownloadIcon, PlusIcon, TrophyIcon } from '../../components/ui/icons'
import g from './games.module.css'

export const dynamic = 'force-dynamic'

export default async function GamesPage({
  searchParams,
}: {
  searchParams: { teamId?: string }
}) {
  const supabase = await createServerClient()

  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  // Fetch teams and the selected-team cookie in parallel
  const [{ data: allTeams }, cookieStore] = await Promise.all([
    supabase.from('teams').select('id, name, is_active').order('created_at'),
    cookies(),
  ])

  const teams = (allTeams ?? []).filter(t => t.is_active !== false)

  // Brand-new user with no teams — send them through the setup wizard
  if (teams.length === 0) redirect('/setup')

  const cookieTeamId = cookieStore.get('selected_team_id')?.value ?? null

  const selectedTeamId =
    (searchParams.teamId && teams.find(t => t.id === searchParams.teamId))
      ? searchParams.teamId
      : (cookieTeamId && teams.find(t => t.id === cookieTeamId))
        ? cookieTeamId
        : teams[0]?.id ?? null

  const selectedTeam = teams.find(t => t.id === selectedTeamId) ?? null

  // What this coach may change on the selected team (the database enforces the same rules).
  const role = await loadTeamRole(supabase, selectedTeamId)
  const canEdit = canEditGames(role)

  const { data: season } = selectedTeamId ? await supabase
    .from('seasons')
    .select('id, name, innings_per_game, webcal_url')
    .eq('team_id', selectedTeamId)
    .eq('is_active', true)
    .maybeSingle() : { data: null }

  // Fetch games, tournaments, and player count in parallel — all only need season.id
  const [
    { data: games },
    { data: tournaments },
    { count: playerCount },
  ] = await Promise.all([
    season
      ? supabase.from('games').select('*').eq('season_id', season.id)
          .order('game_date', { ascending: true })
          .order('game_type', { ascending: false, nullsFirst: false })
          .order('game_time', { ascending: true, nullsFirst: false })
      : Promise.resolve({ data: [] as any[], error: null }),
    season
      ? supabase.from('tournaments').select('id, name, start_date, end_date').eq('season_id', season.id)
      : Promise.resolve({ data: [] as any[], error: null }),
    season
      ? supabase.from('players').select('id', { count: 'exact', head: true }).eq('season_id', season.id).eq('status', 'active')
      : Promise.resolve({ count: 0, data: null, error: null }),
  ])

  const tournamentMap: Record<string, any> = Object.fromEntries(
    (tournaments ?? []).map((t: any) => [t.id, t])
  )

  const allGames = games ?? []
  const today = new Date().toISOString().split('T')[0]
  const firstUpcomingIdx = allGames.findIndex(g => g.game_date > today || (g.game_date === today && g.status !== 'final'))
  const teamName = selectedTeam?.name ?? 'Us'

  // Season record from final scores, and the next game, for the header.
  const record = { W: 0, L: 0, T: 0 }
  for (const game of allGames) {
    const score = game.status === 'final' ? parseScore(game.notes) : null
    if (score) record[gameResult(score)]++
  }
  const hasRecord = record.W + record.L + record.T > 0
  const nextGame = allGames.find(game => game.game_date >= today && game.status !== 'final') ?? null
  const nextLabel = nextGame
    ? new Date(nextGame.game_date + 'T12:00:00').toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
      + (nextGame.game_time ? ` · ${formatTime(nextGame.game_time)}` : '')
    : null
  const teamQuery = selectedTeamId ? `?teamId=${selectedTeamId}` : ''

  const showGettingStarted = teams.length === 0 || !season || allGames.length === 0

  const steps = [
    {
      label: 'Create your team',
      detail: 'Add your team name and set up positions in Settings.',
      done: teams.length > 0,
      href: '/settings',
      cta: 'Go to Settings',
    },
    {
      label: 'Activate a season',
      detail: 'Create a season for your team so you can schedule games.',
      done: !!season,
      href: '/settings',
      cta: 'Go to Settings',
    },
    {
      label: 'Add players to your roster',
      detail: 'Add each player so they appear in the lineup builder.',
      done: (playerCount ?? 0) > 0,
      href: '/roster',
      cta: 'Go to Roster',
    },
    {
      label: 'Schedule your first game',
      detail: 'Create a game and build your first lineup.',
      done: (games ?? []).length > 0,
      href: selectedTeamId ? `/games/new?teamId=${selectedTeamId}` : '/games/new',
      cta: 'New game',
    },
  ]

  return (
    <main className={`games-page-main ${g.main}`}>

      {/* Header + actions. On phones the actions bar sits directly in <main> so it can stick. */}
      <div className={g.headerRow}>
        <div className={g.titleBlock}>
          <div className={g.eyebrow}>
            {season ? <span>{season.name}</span> : <span>Games</span>}
            {season && <><span className={g.eyebrowSep} aria-hidden="true">·</span><span>{allGames.length} {allGames.length === 1 ? 'game' : 'games'}</span></>}
          </div>
          <h1 className={g.title}>{selectedTeam?.name ?? 'Games'}</h1>
          {(hasRecord || nextGame) && (
            <ul className={g.facts}>
              {hasRecord && <li>Record <b>{record.W}–{record.L}{record.T ? `–${record.T}` : ''}</b></li>}
              {nextGame && <li>Next game <b>{nextLabel}</b> vs {nextGame.opponent}</li>}
            </ul>
          )}
        </div>

        {teams.length > 1 && (
          <div className={g.teamSelect}>
            <TeamSelect teams={teams} selectedTeamId={selectedTeamId} className="ui-select" />
          </div>
        )}

        {/* Actions — sticky below the app header on phones */}
        {season && canEdit && (
          <div id="games-sticky-bar" className={g.actions}>
            <Link href={`/games/new${teamQuery}`} className="ui-btn ui-btn-primary">
              <PlusIcon size={18} /> New Game
            </Link>
            <Link href={`/tournaments/new${teamQuery}`} className="ui-btn ui-btn-secondary">
              <TrophyIcon size={18} /> Tournament
            </Link>
            {(season as any).webcal_url ? (
              <div className={g.syncWrap}>
                <SyncPanel
                  seasonId={season.id} teamId={selectedTeamId} canDeleteGames={role === 'owner'}
                  buttonClassName="ui-btn ui-btn-secondary" panelClassName={g.syncPanel}
                />
              </div>
            ) : (
              <Link href={`/games/import${teamQuery}`} className="ui-btn ui-btn-secondary">
                <DownloadIcon size={18} /> GameChanger
              </Link>
            )}
          </div>
        )}
      </div>

      {/* Getting started */}
      {showGettingStarted && (
        <section className={`ui-card ${g.setup}`} aria-labelledby="getting-started">
          <h2 id="getting-started" className={g.setupTitle}>Getting started</h2>
          {steps.map((step, i) => {
            const isNext = !step.done && steps.slice(0, i).every(s => s.done)
            return (
              <div key={step.label} className={g.step} data-state={step.done ? 'done' : isNext ? 'next' : 'later'}>
                <span className={g.stepNum} aria-hidden="true">{step.done ? '✓' : i + 1}</span>
                <div style={{ flex: 1 }}>
                  <div className={g.stepLabel}>
                    {step.label}{step.done && <span className="sr-only"> (done)</span>}
                  </div>
                  {!step.done && <p className={g.stepDetail}>{step.detail}</p>}
                  {isNext && (
                    <Link href={step.href} className="ui-btn ui-btn-primary ui-btn-sm">{step.cta} →</Link>
                  )}
                </div>
              </div>
            )
          })}
        </section>
      )}

      {teams.length > 0 && (
        <>
          {/* No active season */}
          {!season && (
            <div className={g.notice} data-tone="bad" role="status">
              <span>
                No active season for {selectedTeam?.name}.{' '}
                <Link href="/settings">Set one up in Settings →</Link>
              </span>
            </div>
          )}

          {season && !canEdit && (
            <div className={g.notice} role="status">
              View only — you can see {selectedTeam?.name ?? 'this team'}’s games and lineups, but not change them.
            </div>
          )}

          {/* All games — desktop shows two-panel, mobile shows card list */}
          {allGames.length > 0 && (
            <GamesDesktopLayout
              games={allGames}
              tournamentMap={tournamentMap}
              teamName={teamName}
              inningsPerGame={season?.innings_per_game ?? 6}
              firstUpcomingIdx={firstUpcomingIdx}
              role={role}
            />
          )}
        </>
      )}
    </main>
  )
}
