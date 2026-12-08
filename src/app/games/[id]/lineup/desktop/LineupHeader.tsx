'use client'

// Header and toolbar of the desktop lineup builder. Presentational only: every
// action is a callback into the page, which owns saving, navigation guards and
// permissions. The header holds the game and its main actions; rarely used
// actions live in the ⋯ menu; the toolbar holds only what's used while editing.

import type { MouseEvent } from 'react'
import { MenuButton, type MenuEntry } from '../../../../../components/ui/Menu'
import s from './LineupHeader.module.css'

export const STATUS_OPTIONS = [
  { value: 'scheduled', label: 'Scheduled', tone: 'neutral' },
  { value: 'lineup_ready', label: 'Lineup Ready', tone: 'info' },
  { value: 'in_progress', label: 'In Game', tone: 'warn' },
  { value: 'final', label: 'Final', tone: 'good' },
] as const

const statusOption = (v: string | null | undefined) =>
  STATUS_OPTIONS.find(o => o.value === v) ?? STATUS_OPTIONS[0]

type SaveStatus = 'saved' | 'pending' | 'saving' | 'error'

export interface LineupHeaderProps {
  opponent: string
  dateLabel: string
  timeLabel: string
  location: string | null
  status: string | null | undefined
  /** May change the game status (hidden for view-only / locked staff, as before). */
  canChangeStatus: boolean
  statusSaving: boolean
  onStatusChange: (status: string) => void
  /** In-app links that must wait for pending saves: the page passes its guarded navigation. */
  backHref: string
  prevHref: string | null
  nextHref: string | null
  onNavigate: (href: string, opts?: { fullLoad?: boolean }) => void
  save: { status: SaveStatus; label: string }
  /** Show "Saved" (only once the coach has changed something this visit). */
  showSaved: boolean
  canEdit: boolean
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
  printHref: string
  onPrint: () => void
  primary: { label: string; href: string; onClick: () => void; busy: boolean; tone: 'go' | 'live' } | null
  menu: MenuEntry[]
}

export function LineupHeader(p: LineupHeaderProps) {
  const st = statusOption(p.status)
  const guarded = (href: string, opts?: { fullLoad?: boolean }) => (e: MouseEvent) => {
    // Plain clicks go through the page's save-aware navigation; modified clicks open normally.
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return
    e.preventDefault()
    p.onNavigate(href, opts)
  }
  const meta = [p.dateLabel, p.timeLabel, p.location].filter(Boolean).join(' · ')

  return (
    <header className={s.header}>
      <a href={p.backHref} data-leave-handler="page" onClick={guarded(p.backHref)} className={s.back} aria-label="Back to Games">
        <span aria-hidden="true" className={s.chev}>‹</span>
        <span>Games</span>
      </a>

      <div className={s.gameNav}>
        <GameStep dir="prev" href={p.prevHref} onClick={p.prevHref ? guarded(p.prevHref, { fullLoad: true }) : undefined} />
        <GameStep dir="next" href={p.nextHref} onClick={p.nextHref ? guarded(p.nextHref, { fullLoad: true }) : undefined} />
      </div>

      <div className={s.titleBlock}>
        <h1 className={s.title}>vs {p.opponent}</h1>
        <div className={s.meta}>
          {p.canChangeStatus ? (
            <select
              aria-label="Game status"
              className={s.status}
              data-tone={st.tone}
              value={st.value}
              disabled={p.statusSaving}
              onChange={e => p.onStatusChange(e.target.value)}
            >
              {STATUS_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          ) : (
            <span className={s.status} data-tone={st.tone}>{st.label}</span>
          )}
          {meta && <span className={s.metaText}>{meta}</span>}
        </div>
      </div>

      <div className={s.actions}>
        <SaveIndicator status={p.save.status} label={p.save.label} showSaved={p.showSaved} />
        {p.canEdit && (
          <div className={s.undoGroup}>
            <button type="button" className={s.iconBtn} onClick={p.onUndo} disabled={!p.canUndo} aria-label="Undo" title="Undo (⌘Z / Ctrl+Z)">↶</button>
            <button type="button" className={s.iconBtn} onClick={p.onRedo} disabled={!p.canRedo} aria-label="Redo" title="Redo (⌘⇧Z / Ctrl+Y)">↷</button>
          </div>
        )}
        <a href={p.printHref} target="_blank" rel="noopener noreferrer" onClick={p.onPrint} className={s.tonalBtn}>
          Print
        </a>
        {p.primary && (
          <a
            href={p.primary.href}
            data-leave-handler="page"
            aria-disabled={p.primary.busy}
            className={s.primaryBtn}
            data-tone={p.primary.tone}
            onClick={e => { e.preventDefault(); if (!p.primary!.busy) p.primary!.onClick() }}
          >
            {p.primary.label}
          </a>
        )}
        {p.menu.length > 0 && (
          <MenuButton label="More lineup actions" icon={<MoreIcon />} entries={p.menu} triggerClassName={s.iconBtn} />
        )}
      </div>
    </header>
  )
}

function GameStep({ dir, href, onClick }: { dir: 'prev' | 'next'; href: string | null; onClick?: (e: MouseEvent) => void }) {
  const label = dir === 'prev' ? 'Previous game' : 'Next game'
  const glyph = dir === 'prev' ? '‹' : '›'
  if (!href) return <span className={s.stepBtn} aria-disabled="true" title={`No ${label.toLowerCase()}`}>{glyph}</span>
  return (
    <a href={href} data-leave-handler="page" onClick={onClick} className={s.stepBtn} aria-label={label} title={label}>
      {glyph}
    </a>
  )
}

function SaveIndicator({ status, label, showSaved }: { status: SaveStatus; label: string; showSaved: boolean }) {
  const state = status === 'error' ? 'failed' : status === 'saved' ? 'saved' : 'saving'
  const visible = state !== 'saved' || showSaved
  return (
    <span className={s.save} data-state={state} aria-live="polite">
      {visible && (<>
        <span className={s.saveDot} aria-hidden="true" />
        {state === 'failed' ? `⚠ ${label}` : label}
      </>)}
    </span>
  )
}

function MoreIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
      <circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" />
    </svg>
  )
}

// ── Toolbar ─────────────────────────────────────────────────────────────────

export interface LineupToolbarProps {
  viewMode: 'grid' | 'field'
  onViewMode: (v: 'grid' | 'field') => void
  innings: number
  canEditInnings: boolean
  onInnings: (delta: number) => void
  progress: { complete: number; total: number; issues: number; hasPlayers: boolean }
  badge: { text: string; tone: 'warn' | 'info' } | null
}

export function LineupToolbar(p: LineupToolbarProps) {
  const { complete, total, issues, hasPlayers } = p.progress
  return (
    <div className={s.toolbar} role="toolbar" aria-label="Lineup tools">
      <div className={s.seg} role="group" aria-label="View">
        <button type="button" aria-pressed={p.viewMode === 'grid'} onClick={() => p.onViewMode('grid')}>Grid</button>
        <button type="button" aria-pressed={p.viewMode === 'field'} onClick={() => p.onViewMode('field')}>Field</button>
      </div>

      {p.canEditInnings ? (
        <div className={s.stepper} role="group" aria-label="Innings">
          <button type="button" onClick={() => p.onInnings(-1)} disabled={p.innings <= 6} aria-label="Fewer innings" title="Fewer innings">−</button>
          <span className={s.stepperValue}>{p.innings} innings</span>
          <button type="button" onClick={() => p.onInnings(1)} disabled={p.innings >= 9} aria-label="More innings" title="More innings">+</button>
        </div>
      ) : (
        <span className={s.plainValue}>{p.innings} innings</span>
      )}

      {hasPlayers && (
        <span className={s.progress} aria-live="polite">
          {complete === total && issues === 0
            ? <span className={s.progressOk}>✓ All {total} innings set</span>
            : <>
                {complete} of {total} innings set
                {issues > 0 && <> · <b>{issues} {issues === 1 ? 'inning needs' : 'innings need'} a fix</b></>}
              </>}
        </span>
      )}

      <div className={s.spacer} />

      {p.badge && <span className={s.badge} data-tone={p.badge.tone}>{p.badge.text}</span>}
    </div>
  )
}
