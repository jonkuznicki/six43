'use client'

import { useState, useEffect } from 'react'
import Link from 'next/link'
import GameCard from './GameCard'
import GamePreviewPanel from './GamePreviewPanel'
import ScrollToToday from './ScrollToToday'
import { formatTime } from '../../lib/formatTime'
import { parseScore, gameResult } from '../../lib/parseScore'
import type { TeamRole } from '../../lib/teamAccess'
import { PrintIcon, TrophyIcon } from '../../components/ui/icons'
import css from './games.module.css'

// ── Compact game row for the desktop left panel ────────────────────────────────

/** Status shown on a row; scheduled games need no label (the date says it). */
const ROW_STATUS: Record<string, { tone: string; label: string }> = {
  lineup_ready: { tone: 'info', label: 'Ready' },
  in_progress:  { tone: 'warn', label: 'Live' },
}

function dateParts(d: string) {
  const date = new Date(d + 'T12:00:00')
  return {
    month:   date.toLocaleDateString('en-US', { month: 'short' }),
    day:     date.getDate(),
    weekday: date.toLocaleDateString('en-US', { weekday: 'short' }),
    full:    date.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' }),
  }
}

function GameListRow({
  game,
  selected,
  onSelect,
  inTournament,
}: {
  game: any
  selected: boolean
  onSelect: (g: any) => void
  inTournament?: boolean
}) {
  const isPlaceholder  = !!game.is_placeholder
  const today          = new Date().toISOString().split('T')[0]
  const isStale        = isPlaceholder && game.game_date < today
  const isPrintable    = game.status === 'lineup_ready'
  const isFinal        = game.status === 'final'
  const score          = isFinal ? parseScore(game.notes) : null
  const result         = score ? gameResult(score) : null
  const status         = ROW_STATUS[game.status]
  const when           = dateParts(game.game_date)
  const opponent       = isPlaceholder ? game.opponent : `vs ${game.opponent}`
  const time           = game.game_time ? formatTime(game.game_time) : null
  const meta = [when.weekday, time, game.location || null].filter(Boolean).join(' · ')
  const spoken = score
    ? `, final ${score.us}–${score.them} (${result})`
    : status ? `, ${status.label}` : isFinal ? ', final' : ''

  return (
    <div className={css.rowWrap} data-in-tournament={inTournament || undefined}>
      <button
        type="button"
        onClick={() => onSelect(game)}
        className={css.row}
        aria-pressed={selected}
        data-final={isFinal || undefined}
        aria-label={`${opponent}, ${when.full}${time ? ', ' + time : ''}${spoken}${isStale ? ', needs a swap' : ''}`}
      >
        <span className={css.dateChip} aria-hidden="true">
          <span className={css.chipMonth}>{when.month}</span>
          <span className={css.chipDay}>{when.day}</span>
        </span>

        <span className={css.rowText} aria-hidden="true">
          <span className={css.opponent}>
            {opponent}
            {isStale && <span className={css.warnMark} title="Placeholder needs a swap">⚠</span>}
          </span>
          <span className={css.rowMeta}>{meta}</span>
        </span>

        <span className={css.rowStatus} aria-hidden="true">
          {score ? (
            <span className={css.result} data-result={result}>{result} {score.us}–{score.them}</span>
          ) : status ? (
            <span className="ui-pill" data-tone={status.tone}>{status.label}</span>
          ) : isFinal ? (
            <span className="ui-pill" data-tone="good">Final</span>
          ) : null}
        </span>
      </button>

      {/* Print shortcut — only for lineup_ready games */}
      {isPrintable && (
        <Link
          href={`/games/${game.id}/print`}
          target="_blank"
          rel="noopener noreferrer"
          title="Print lineup"
          aria-label={`Print lineup: ${opponent}`}
          className={css.printLink}
        >
          <PrintIcon size={18} />
        </Link>
      )}
    </div>
  )
}

// ── Main component ─────────────────────────────────────────────────────────────

export default function GamesDesktopLayout({
  games,
  tournamentMap,
  teamName,
  inningsPerGame,
  firstUpcomingIdx,
  role,
}: {
  games: any[]
  tournamentMap: Record<string, any>
  teamName: string
  inningsPerGame: number
  firstUpcomingIdx: number
  /** The signed-in coach's role on this team (controls which actions are offered). */
  role: TeamRole | null
}) {
  const [selectedGame, setSelectedGame] = useState<any>(null)

  // On desktop mount, pre-select the first upcoming (or most recent) game
  // and scroll the list panel to the upcoming section
  useEffect(() => {
    if (typeof window !== 'undefined' && window.innerWidth >= 768 && games.length > 0) {
      const upcoming = firstUpcomingIdx >= 0 ? games[firstUpcomingIdx] : null
      setSelectedGame(upcoming ?? games[games.length - 1])

      if (firstUpcomingIdx > 0) {
        requestAnimationFrame(() => requestAnimationFrame(() => {
          const panel  = document.querySelector('.games-list-panel')
          const anchor = document.getElementById('today-anchor-desktop')
          if (panel && anchor) {
            const panelRect  = panel.getBoundingClientRect()
            const anchorRect = anchor.getBoundingClientRect()
            panel.scrollTop += anchorRect.top - panelRect.top - 8
          }
        }))
      }
    }
  }, [])

  // Shared game-list renderer used by both mobile and desktop left panel
  function renderGameList(forDesktop: boolean) {
    const shownTournamentIds = new Set<string>()
    const tournamentLastIdx: Record<string, number> = {}
    games.forEach((g, i) => {
      if (g.tournament_id) tournamentLastIdx[g.tournament_id] = i
    })

    return games.map((g, idx) => {
      const showTournamentHeader = g.tournament_id && !shownTournamentIds.has(g.tournament_id)
      if (showTournamentHeader) shownTournamentIds.add(g.tournament_id)
      const tournament      = g.tournament_id ? tournamentMap[g.tournament_id] : null
      const isLastInTournament = g.tournament_id && tournamentLastIdx[g.tournament_id] === idx

      return (
        <div key={g.id}>
          {/* "Earlier" label above past games */}
          {idx === 0 && firstUpcomingIdx !== 0 && (
            <div className={css.listLabel}>Earlier</div>
          )}

          {/* "Upcoming" section label */}
          {idx === firstUpcomingIdx && (
            <div id={forDesktop ? 'today-anchor-desktop' : 'today-anchor'} className={css.listLabel}>
              Upcoming
            </div>
          )}

          {/* Tournament header */}
          {showTournamentHeader && tournament && (
            <Link href={`/tournaments/${g.tournament_id}`} style={{ textDecoration: 'none', display: 'block' }}>
              {forDesktop ? (
                <span className={css.tournament}>
                  <TrophyIcon size={15} /> {tournament.name}
                </span>
              ) : (
                <div style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '8px 12px',
                  borderRadius: '8px 8px 0 0',
                  marginTop: idx > 0 ? '0.5rem' : 0,
                  background: 'rgba(var(--accent-rgb),0.07)',
                  borderTop: '0.5px solid rgba(var(--accent-rgb),0.25)',
                  borderLeft: '0.5px solid rgba(var(--accent-rgb),0.25)',
                  borderRight: '0.5px solid rgba(var(--accent-rgb),0.25)',
                }}>
                  <div>
                    <span style={{ fontSize: '11px', fontWeight: 700, color: 'var(--accent)',
                      textTransform: 'uppercase', letterSpacing: '0.07em', marginRight: '8px' }}>
                      Tournament
                    </span>
                    <span style={{ fontSize: '13px', fontWeight: 600, color: 'var(--fg)' }}>
                      {tournament.name}
                    </span>
                  </div>
                  <span style={{ fontSize: '12px', color: 'var(--accent)' }}>›</span>
                </div>
              )}
            </Link>
          )}

          {/* Game row */}
          {forDesktop ? (
            <GameListRow
              game={g}
              selected={selectedGame?.id === g.id}
              onSelect={setSelectedGame}
              inTournament={!!g.tournament_id}
            />
          ) : (
            <div style={g.tournament_id ? {
              borderLeft: '0.5px solid rgba(var(--accent-rgb),0.25)',
              borderRight: '0.5px solid rgba(var(--accent-rgb),0.25)',
              padding: '0 4px',
            } : {}}>
              <GameCard game={g} teamName={teamName} role={role} />
            </div>
          )}

          {/* Tournament footer (mobile only) */}
          {!forDesktop && isLastInTournament && tournament && (
            <Link href={`/tournaments/${g.tournament_id}`} style={{ textDecoration: 'none', display: 'block' }}>
              <div style={{
                display: 'flex', alignItems: 'center', justifyContent: 'flex-end',
                padding: '6px 12px', borderRadius: '0 0 8px 8px',
                background: 'rgba(var(--accent-rgb),0.04)',
                borderBottom: '0.5px solid rgba(var(--accent-rgb),0.25)',
                borderLeft: '0.5px solid rgba(var(--accent-rgb),0.25)',
                borderRight: '0.5px solid rgba(var(--accent-rgb),0.25)',
                marginBottom: '0.5rem',
              }}>
                <span style={{ fontSize: '11px', color: 'var(--accent)', fontWeight: 600 }}>
                  View tournament →
                </span>
              </div>
            </Link>
          )}
        </div>
      )
    })
  }

  return (
    <>
      {/* ── Mobile layout (hidden on desktop via CSS) ── */}
      <div className="games-mobile-list">
        <ScrollToToday hasPastGames={firstUpcomingIdx > 0} />
        {renderGameList(false)}
      </div>

      {/* ── Desktop two-panel layout (hidden on mobile via CSS) ── */}
      <div className="games-desktop-layout">
        {/* Left: compact game list */}
        <div className="games-list-panel">
          {renderGameList(true)}
        </div>

        {/* Right: preview panel */}
        <div className="games-preview-panel">
          {selectedGame ? (
            <GamePreviewPanel
              key={selectedGame.id}
              game={selectedGame}
              inningsPerGame={inningsPerGame}
              teamName={teamName}
              onDeleted={() => setSelectedGame(null)}
              role={role}
            />
          ) : (
            <div className="ui-empty">
              Select a game to see its lineup, battery and score.
            </div>
          )}
        </div>
      </div>
    </>
  )
}
