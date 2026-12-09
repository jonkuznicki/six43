'use client'

import { usePathname, useRouter } from 'next/navigation'
import { useTheme } from './ThemeProvider'
import { useState, useEffect } from 'react'
import { createClient } from '../lib/supabase'
import { getSelectedTeamId, setSelectedTeamId } from '../lib/selectedTeam'
import { ShellBrand, SidebarFooter, SidebarNav, SidebarSpacer, TeamCard } from '../components/shell/Shell'

const HIDDEN_PATHS = ['/', '/login']

export default function Sidebar() {
  const pathname = usePathname()
  const router   = useRouter()
  const { theme, toggle } = useTheme()
  const supabase = createClient()

  const [teams,          setTeams]          = useState<any[]>([])
  const [season,         setSeason]         = useState<any>(null)
  const [selectedTeamId, setTeamIdState]    = useState<string | null>(null)
  const [loadedTeamId,   setLoadedTeamId]   = useState<string | null>(null)

  // Load teams + active season on mount
  useEffect(() => {
    async function load() {
      const { data: allTeams } = await supabase.from('teams').select('id, name, is_active').order('created_at')
      const active = (allTeams ?? []).filter((t: any) => t.is_active !== false)
      setTeams(active)

      const cookieId = getSelectedTeamId()
      const teamId = (cookieId && active.find((t: any) => t.id === cookieId))
        ? cookieId
        : active[0]?.id ?? null
      setTeamIdState(teamId)

      if (teamId) {
        await loadSeason(teamId)
        setLoadedTeamId(teamId)
      }
    }
    load()
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function loadSeason(teamId: string) {
    const { data: s } = await supabase
      .from('seasons')
      .select('id, name')
      .eq('team_id', teamId)
      .eq('is_active', true)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    setSeason(s)
  }

  async function handleTeamChange(teamId: string) {
    setTeamIdState(teamId)
    setSelectedTeamId(teamId)
    await loadSeason(teamId)
    // Navigate to games with new team so server components re-read the cookie
    router.push(`/games?teamId=${teamId}`)
  }

  if (HIDDEN_PATHS.includes(pathname)) return null

  const selectedTeam = teams.find((t: any) => t.id === selectedTeamId)

  return (
    <aside className="sidebar">
      <ShellBrand />
      {selectedTeam && (
        <TeamCard
          teamName={selectedTeam.name}
          seasonName={season?.name}
          teams={teams}
          selectedTeamId={selectedTeamId}
          onChange={handleTeamChange}
        />
      )}
      <SidebarNav pathname={pathname} />
      <SidebarSpacer />
      <SidebarFooter pathname={pathname} theme={theme} onToggleTheme={toggle} />
    </aside>
  )
}
