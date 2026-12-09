'use client'

import { useState, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../lib/supabase'
import { formatTime } from '../../lib/formatTime'
import { parseScore, gameResult } from '../../lib/parseScore'
import GameEditButton from './[id]/GameEditButton'
import BoxScoreInput from './[id]/BoxScoreInput'
import { canDeleteGame, canEditGames, describeChangeError, type TeamRole } from '../../lib/teamAccess'
import { ChevronRightIcon, ClockIcon, PinIcon, PrintIcon } from '../../components/ui/icons'
import css from './games.module.css'

const STATUS_LABEL: Record<string, { tone: string; label: string }> = {
  scheduled:    { tone: 'neutral', label: 'Scheduled' },
  lineup_ready: { tone: 'info',    label: 'Lineup Ready' },
  in_progress:  { tone: 'warn',    label: 'Live' },
  final:        { tone: 'good',    label: 'Final' },
}

/** The lineup builder's existing pitcher/catcher colors (unchanged), used to
 *  fill the inning badges, and the dark ink that stays readable on them. */
export const POSITION_SWATCH: Record<'P' | 'C', string> = { P: '#4B9CD3', C: '#E090B0' }
export const BADGE_INK = '#0E1A14'

function lastName(player: any) {
  return player?.last_name ?? player?.first_name ?? '—'
}

export default function GamePreviewPanel({
  game,
  inningsPerGame,
  teamName,
  onDeleted,
  role,
}: {
  game: any
  inningsPerGame: number
  teamName?: string
  onDeleted?: () => void
  role: TeamRole | null
}) {
  const supabase  = createClient()
  const router    = useRouter()
  const canEdit   = canEditGames(role)
  const canDelete = canDeleteGame(role, game)
  const [slots,          setSlots]          = useState<any[]>([])
  const [loading,        setLoading]        = useState(true)
  const [confirmDelete,  setConfirmDelete]  = useState(false)
  const [deleting,       setDeleting]       = useState(false)
  const [deleteError,    setDeleteError]    = useState<string | null>(null)

  useEffect(() => { setConfirmDelete(false); setDeleteError(null) }, [game.id])

  useEffect(() => {
    setLoading(true)
    supabase
      .from('lineup_slots')
      .select('*, player:players(first_name, last_name, jersey_number)')
      .eq('game_id', game.id)
      .order('batting_order', { ascending: true, nullsFirst: false })
      .then(({ data }) => { setSlots(data ?? []); setLoading(false) })
  }, [game.id])

  const date      = new Date(game.game_date + 'T12:00:00')
  const formatted = date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })
  const sc        = STATUS_LABEL[game.status] ?? STATUS_LABEL.scheduled
  const score     = game.status === 'final' ? parseScore(game.notes) : null
  const result    = score ? gameResult(score) : null
  const isPlaceholder = !!game.is_placeholder
  const lineupHref = `/games/${game.id}/lineup/desktop`


  const activeSlots  = slots.filter(s => s.availability !== 'absent')
  const absentSlots  = slots.filter(s => s.availability === 'absent')
  const hasLineup    = activeSlots.some(s => (s.inning_positions ?? []).some(Boolean))
  const inningCount  = game.innings_played ?? inningsPerGame ?? 6
  const innings      = Array.from({ length: inningCount }, (_, i) => i)

  // An inning is "filled" only when every active player has a position assigned
  const inningsFilled = innings.filter(ii =>
    activeSlots.length > 0 && activeSlots.every(s => (s.inning_positions ?? [])[ii] != null)
  ).length

  // P/C runs — collapse consecutive same-name innings into ranges
  function buildRuns(position: string) {
    const runs: { name: string; start: number; end: number }[] = []
    for (const ii of innings) {
      const match = activeSlots.find(s => (s.inning_positions ?? [])[ii] === position)
      const name  = match ? lastName(match.player) : null
      if (!name) continue
      const last = runs[runs.length - 1]
      if (last && last.name === name) last.end = ii + 1
      else runs.push({ name, start: ii + 1, end: ii + 1 })
    }
    return runs
  }

  const pitcherRuns = buildRuns('P')
  const catcherRuns = buildRuns('C')

  async function deleteGame() {
    setDeleting(true)
    setDeleteError(null)
    const { error } = await supabase.from('games').delete().eq('id', game.id)
    if (error) {
      setDeleting(false); setConfirmDelete(false)
      setDeleteError(describeChangeError(error, 'The game'))
      return
    }
    onDeleted?.()
    router.refresh()
  }

  const lineupLabel = !canEdit ? 'View Lineup' : hasLineup ? 'Edit Lineup' : 'Build Lineup'
  const lineupComplete = activeSlots.length > 0 && inningsFilled === inningCount

  return (
    <article className={`ui-card ${css.preview}`} aria-labelledby={`preview-title-${game.id}`}>

      {/* ── Header ── */}
      <header className={css.previewHead}>
        <div className={css.previewWhen}>
          <span>{formatted}</span>
          {game.game_time && <span><ClockIcon size={15} />{formatTime(game.game_time)}</span>}
          {game.location && <span><PinIcon size={15} />{game.location}</span>}
        </div>
        <div className={css.previewTitleRow}>
          <h2 id={`preview-title-${game.id}`} className={css.previewTitle}>
            {isPlaceholder ? game.opponent : `vs ${game.opponent}`}
          </h2>
          {!isPlaceholder && <span className="ui-pill" data-tone={sc.tone}>{sc.label}</span>}
        </div>
      </header>

      {/* ── Scoreboard (final games with a score) ── */}
      {score && (
        <Scoreboard
          teamName={teamName ?? 'Us'} opponent={game.opponent ?? 'Opponent'}
          score={score} result={result} location={game.location}
        />
      )}

      {/* ── Lineup ── */}
      <section className={css.section} aria-label="Lineup">
        <h3 className="ui-section-label">Lineup</h3>
        {loading ? (
          <div className="ui-skeleton" style={{ height: 26, maxWidth: 320 }} aria-label="Loading lineup" />
        ) : !hasLineup ? (
          <p className={css.muted}>No lineup yet.</p>
        ) : (
          <>
            <div className={css.meter} role="img" aria-label={`${inningsFilled} of ${inningCount} innings set`}>
              {innings.map(ii => {
                const filled = activeSlots.length > 0 && activeSlots.every(s => (s.inning_positions ?? [])[ii] != null)
                return <span key={ii} className={css.meterCell} data-filled={filled || undefined}>{ii + 1}</span>
              })}
            </div>
            <div className={css.meterCaption} aria-hidden="true">
              {lineupComplete
                ? <span className={css.meterDone}>✓ All {inningCount} innings set</span>
                : <><b>{inningsFilled} of {inningCount}</b> innings set</>}
            </div>
          </>
        )}
      </section>

      {/* ── Pitchers & Catchers ── */}
      {!loading && hasLineup && (
        <section className={css.section} aria-label="Battery">
          <div className={css.battery}>
            <BatteryCard title="Pitchers" position="P" runs={pitcherRuns} />
            <BatteryCard title="Catchers" position="C" runs={catcherRuns} />
          </div>
        </section>
      )}

      {/* ── Absent players ── */}
      {!loading && absentSlots.length > 0 && (
        <section className={css.section} aria-label="Absent players">
          <h3 className="ui-section-label">Absent</h3>
          <div className={css.absent}>
            {absentSlots.map(s => `${s.player?.first_name} ${s.player?.last_name}`).join(', ')}
          </div>
        </section>
      )}

      {/* ── Box score (final games) ── */}
      {game.status === 'final' && (
        <section className={css.section} aria-label="Line score">
          <BoxScoreInput
            gameId={game.id}
            notes={game.notes}
            inningCount={inningCount}
            teamName={teamName ?? 'Us'}
            opponent={game.opponent ?? 'Opponent'}
            readOnly={!canEdit}
          />
        </section>
      )}

      {/* ── Actions ── */}
      <div className={css.previewActions}>
        <Link href={lineupHref} className="ui-btn ui-btn-primary ui-btn-lg">
          {lineupLabel} <ChevronRightIcon size={18} />
        </Link>
        {game.status === 'lineup_ready' && (
          <Link
            href={`/games/${game.id}/print`}
            target="_blank" rel="noopener noreferrer"
            className="ui-btn ui-btn-secondary"
          >
            <PrintIcon size={18} /> Print
          </Link>
        )}
        {canEdit && <GameEditButton game={game} canDelete={canDelete} triggerClassName="ui-btn ui-btn-secondary" triggerLabel="Edit details" />}
        <div className={css.grow} />
        {!canDelete ? null : confirmDelete ? (
          <div className={css.confirmDelete} role="group" aria-label="Confirm delete">
            <span>Delete this game?</span>
            <button type="button" onClick={deleteGame} disabled={deleting} aria-busy={deleting || undefined}
              className="ui-btn ui-btn-sm ui-btn-danger-solid">
              {deleting ? 'Deleting…' : 'Yes, delete'}
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className="ui-btn ui-btn-sm ui-btn-quiet">Cancel</button>
          </div>
        ) : (
          <button type="button" onClick={() => setConfirmDelete(true)} className="ui-btn ui-btn-sm ui-btn-danger">Delete game</button>
        )}
      </div>
      {deleteError && (
        <div role="alert" className={css.error}>{deleteError}</div>
      )}
    </article>
  )
}

function BatteryCard({ title, position, runs }: {
  title: string
  position: 'P' | 'C'
  runs: { name: string; start: number; end: number }[]
}) {
  return (
    <div className={css.batteryCard}>
      <h3 className="ui-section-label">{title}</h3>
      {runs.length === 0 ? (
        <p className={css.muted}>Not set yet</p>
      ) : (
        <ul className={css.batteryList}>
          {runs.map((run, i) => (
            <li key={i} className={css.batteryRow}>
              <span
                className={css.inningBadge}
                data-position={position}
                style={{ '--pos-color': POSITION_SWATCH[position], color: BADGE_INK } as React.CSSProperties}
              >
                <span className={css.inningBadgePos} aria-hidden="true">{position}</span>
                {run.start === run.end ? `Inn ${run.start}` : `Inn ${run.start}–${run.end}`}
              </span>
              <span className={css.batteryName}>{run.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** Final score in a scoreboard: away team on top, home team below. */
function Scoreboard({ teamName, opponent, score, result, location }: {
  teamName: string
  opponent: string
  score: { us: number; them: number }
  result: 'W' | 'L' | 'T' | null
  location?: string | null
}) {
  const us   = { name: teamName, runs: score.us, us: true }
  const them = { name: opponent, runs: score.them, us: false }
  const rows = location === 'Away' ? [us, them] : [them, us]
  const word = result === 'W' ? 'Win' : result === 'L' ? 'Loss' : 'Tie'
  return (
    <div className={css.scoreboard} role="group" aria-label={`Final score: ${teamName} ${score.us}, ${opponent} ${score.them}. ${word}.`}>
      <div className={css.sbHead} aria-hidden="true">
        <span>Final</span>
        {result && <span className={css.sbResult}>{word}</span>}
      </div>
      {rows.map(r => (
        <div key={r.name + r.us} className={css.sbRow} data-us={r.us || undefined} aria-hidden="true">
          <span className={css.sbTeam}>{r.name}</span>
          <span className={css.sbRuns}>{r.runs}</span>
        </div>
      ))}
    </div>
  )
}
