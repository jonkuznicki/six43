'use client'

import { useEffect, useRef, useState } from 'react'
import { usePathname } from 'next/navigation'
import Link from 'next/link'
import { createClient } from '../../../lib/supabase'
import { parseScore, gameResult } from '../../../lib/parseScore'
import { useTheme } from '../../ThemeProvider'
import { ShellBrand, SidebarFooter, SidebarNav, TeamCard } from '../../../components/shell/Shell'
import g from './gameNav.module.css'

// Print page renders without sidebar chrome
const STANDALONE = ['/print']

/** Dot tone per status (theme status colors; the label is in the row's title). */
const STATUS_TONE: Record<string, string> = {
  lineup_ready: 'info',
  in_progress:  'warn',
}

function formatDate(d: string) {
  return new Date(d + 'T12:00:00').toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

function GameNavItem({ game, currentId }: { game: any; currentId: string }) {
  const isActive    = game.id === currentId
  const isFinal     = game.status === 'final'
  const score       = isFinal ? parseScore(game.notes) : null
  const result      = score ? gameResult(score) : null
  const tone        = STATUS_TONE[game.status]

  return (
    <Link
      href={`/games/${game.id}/lineup/desktop`}
      className={g.item}
      aria-current={isActive ? 'page' : undefined}
      data-final={isFinal || undefined}
    >
      <span className={g.marker} aria-hidden="true">
        {result
          ? <span className={g.result} data-result={result}>{result}</span>
          : <span className={g.dot} data-tone={tone} />}
      </span>
      <span className={g.text}>
        <span className={g.opponent}>{game.is_placeholder ? game.opponent : `vs ${game.opponent}`}</span>
        <span className={g.date}>{formatDate(game.game_date)}</span>
      </span>
      {score && <span className={g.score} data-result={result}>{score.us}–{score.them}</span>}
    </Link>
  )
}

export default function GameLayout({
  children,
  params,
}: {
  children: React.ReactNode
  params: { id: string }
}) {
  const pathname              = usePathname()
  const { theme, toggle }     = useTheme()
  const [games,      setGames]      = useState<any[]>([])
  const [seasonName, setSeasonName] = useState<string | null>(null)
  const [teamName,   setTeamName]   = useState<string | null>(null)
  const scrollRef    = useRef<HTMLDivElement>(null)
  const upcomingRef  = useRef<HTMLDivElement>(null)
  const didScrollRef = useRef(false)

  // Hide the global sidebar and remove its margin offset
  useEffect(() => {
    document.body.classList.add('games-fullscreen')
    return () => document.body.classList.remove('games-fullscreen')
  }, [])

  // Fetch this game's season → then all games in that season
  useEffect(() => {
    const supabase = createClient()
    supabase
      .from('games')
      .select('season_id, season:seasons(name, team:teams(name))')
      .eq('id', params.id)
      .single()
      .then(async ({ data: g }) => {
        if (!g) return
        const season = g.season as any
        setSeasonName(season?.name ?? null)
        setTeamName(season?.team?.name ?? null)

        const { data: allGames } = await supabase
          .from('games')
          .select('id, opponent, game_date, game_time, status, notes, is_placeholder')
          .eq('season_id', g.season_id)
          .order('game_date', { ascending: true })
          .order('game_time', { ascending: true, nullsFirst: false })

        setGames(allGames ?? [])
      })
  }, [params.id])

  // Scroll the list to the upcoming section once games load.
  // Double rAF ensures layout has settled before measuring offsetTop.
  useEffect(() => {
    if (games.length === 0 || didScrollRef.current) return
    didScrollRef.current = true
    requestAnimationFrame(() => requestAnimationFrame(() => {
      if (scrollRef.current && upcomingRef.current) {
        const containerTop = scrollRef.current.getBoundingClientRect().top
        const upcomingTop  = upcomingRef.current.getBoundingClientRect().top
        scrollRef.current.scrollTop += upcomingTop - containerTop - 8
      }
    }))
  }, [games])

  // Print page — render without sidebar chrome
  if (STANDALONE.some(p => pathname.includes(p))) return <>{children}</>

  const today    = new Date().toISOString().split('T')[0]
  const upcoming = games.filter(g => g.game_date >= today && g.status !== 'final')
  // Past in chronological order (oldest → newest, top → bottom) so upcoming lands below
  const past     = games.filter(g => g.game_date < today || g.status === 'final')


  return (
    <div style={{ display: 'flex', minHeight: '100vh', background: 'var(--bg)', color: 'var(--fg)' }}>

      {/* ── Left sidebar (desktop only, controlled by CSS) ── */}
      <aside className={`games-left-nav ${g.aside}`}>
        <ShellBrand />
        {teamName && <TeamCard teamName={teamName} seasonName={seasonName} />}
        <SidebarNav pathname={pathname} />

        {/* ── Schedule (scrollable) ── */}
        <div ref={scrollRef} className={g.schedule}>
          <div className={g.scheduleTitle}>Schedule</div>

          {/* Past games — chronological, scroll up to see */}
          {past.length > 0 && (
            <div style={{ marginBottom: upcoming.length > 0 ? '6px' : 0 }}>
              <div className={g.group}>Past</div>
              {past.map(game => <GameNavItem key={game.id} game={game} currentId={params.id} />)}
            </div>
          )}

          {/* Upcoming games — page lands here on load */}
          {upcoming.length > 0 && (
            <div ref={upcomingRef}>
              <div className={g.group}>Upcoming</div>
              {upcoming.map(game => <GameNavItem key={game.id} game={game} currentId={params.id} />)}
            </div>
          )}

          {games.length === 0 && <div className={g.loading}>Loading…</div>}
        </div>

        <SidebarFooter pathname={pathname} theme={theme} onToggleTheme={toggle} />
      </aside>

      {/* ── Content area ── */}
      <div className="games-fullscreen-content" style={{ flex: 1, minWidth: 0 }}>
        {children}
      </div>

    </div>
  )
}
