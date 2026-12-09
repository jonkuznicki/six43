'use client'

// Building blocks of the Six43 app shell, shared by the global sidebar
// (app/Sidebar.tsx), the game sidebar (app/games/[id]/layout.tsx), the mobile
// header and the bottom navigation. Links stay plain Next <Link>s, so the
// lineup pages' leave guard (lib/lineup/leaveGuard) still sees every click.

import Link from 'next/link'
import type { ComponentType } from 'react'
import { Wordmark } from '../brand/Wordmark'
import { DiamondBadge } from '../brand/DiamondBadge'
import { Tagline } from '../brand/Tagline'
import {
  BallIcon, ChevronDownIcon, ClockIcon, DiamondIcon, ExternalIcon, GamesIcon,
  HelpIcon, MoonIcon, SettingsIcon, SunIcon, TeamIcon, type IconProps,
} from '../ui/icons'
import s from './shell.module.css'

export type NavItem = { href: string; label: string; short: string; icon: ComponentType<IconProps> }

/** Every existing route keeps its place; sections only group them visually
 *  (direction: Games · Team · Stats). */
export const NAV_SECTIONS: { label: string; items: NavItem[] }[] = [
  { label: 'Game day', items: [
    { href: '/games',       label: 'Games',        short: 'Games',     icon: GamesIcon },
    { href: '/pitching',    label: 'Pitching',     short: 'Pitching',  icon: BallIcon },
  ] },
  { label: 'Team', items: [
    { href: '/roster',      label: 'Roster',       short: 'Roster',    icon: TeamIcon },
    { href: '/depth-chart', label: 'Depth Chart',  short: 'Positions', icon: DiamondIcon },
  ] },
  { label: 'Stats', items: [
    { href: '/fairness',    label: 'Playing Time', short: 'Time',      icon: ClockIcon },
  ] },
]

/** Bottom-navigation order on phones (unchanged from before). */
export const BOTTOM_NAV: NavItem[] = ['/games', '/pitching', '/fairness', '/roster', '/depth-chart']
  .map(href => NAV_SECTIONS.flatMap(sec => sec.items).find(i => i.href === href)!)

export const isActive = (pathname: string, href: string) => pathname.startsWith(href)

/** The approved wordmark, in the right artwork for the current theme. Both are
 *  rendered and CSS shows one, so there's no flash before the theme loads. */
export function ThemedWordmark({ height = 30, variant = 'full' }: { height?: number; variant?: 'full' | 'compact' }) {
  return (
    <>
      <Wordmark variant={variant} tone="onLight" height={height} title="Six43" className="theme-light-only" />
      <Wordmark variant={variant} tone="onDark" height={height} title="Six43" className="theme-dark-only" />
    </>
  )
}

export function ShellBrand({ href = '/games' }: { href?: string }) {
  return (
    <div className={s.brand}>
      <Link href={href} className={s.brandLink} aria-label="Six43 home: Games">
        <ThemedWordmark height={30} />
      </Link>
    </div>
  )
}

/** Team + season card. With several teams it's a switcher (a native select
 *  laid over the card); with one it's a label. */
export function TeamCard({
  teamName, seasonName, teams, selectedTeamId, onChange,
}: {
  teamName: string
  seasonName?: string | null
  teams?: { id: string; name: string }[]
  selectedTeamId?: string | null
  onChange?: (teamId: string) => void
}) {
  const switchable = !!onChange && (teams?.length ?? 0) > 1
  return (
    <div className={`${s.team} ${switchable ? s.teamSwitchable : ''}`}>
      <DiamondBadge size={30} title="" />
      <div className={s.teamText}>
        <div className={s.teamName}>{teamName}</div>
        {seasonName && <div className={s.season}>{seasonName}</div>}
      </div>
      {switchable && (
        <>
          <span className={s.teamChevron}><ChevronDownIcon size={16} /></span>
          <select
            className={s.teamSelect}
            aria-label="Switch team"
            value={selectedTeamId ?? ''}
            onChange={e => onChange!(e.target.value)}
          >
            {teams!.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
        </>
      )}
    </div>
  )
}

export function SidebarNav({ pathname }: { pathname: string }) {
  return (
    <nav className={s.nav} aria-label="Main">
      {NAV_SECTIONS.map(section => (
        <div key={section.label} role="group" aria-label={section.label}>
          <div className={s.navSection} aria-hidden="true">{section.label}</div>
          {section.items.map(item => {
            const Icon = item.icon
            return (
              <Link
                key={item.href}
                href={item.href}
                className={s.navItem}
                aria-current={isActive(pathname, item.href) ? 'page' : undefined}
              >
                <Icon size={20} />
                {item.label}
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}

export function SidebarFooter({ pathname, theme, onToggleTheme }: {
  pathname: string
  theme: 'dark' | 'light'
  onToggleTheme: () => void
}) {
  return (
    <div className={s.footer}>
      <Link href="/settings" className={s.footItem}
        aria-current={pathname.startsWith('/settings') ? 'page' : undefined}>
        <SettingsIcon size={18} />
        <span>Team Settings</span>
      </Link>
      <button type="button" onClick={onToggleTheme} className={s.footItem}>
        {theme === 'dark' ? <SunIcon size={18} /> : <MoonIcon size={18} />}
        <span>{theme === 'dark' ? 'Light mode' : 'Dark mode'}</span>
      </button>
      <Link href="/help" className={s.footItem}>
        <HelpIcon size={18} />
        <span>Help &amp; FAQ</span>
      </Link>
      <Link href="/" className={s.footItem}>
        <ExternalIcon size={18} />
        <span>Back to six43.com</span>
      </Link>
      <Tagline as="div" className={s.tagline} />
    </div>
  )
}

export function SidebarSpacer() {
  return <div className={s.spacer} />
}

export { s as shellStyles }
