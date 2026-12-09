'use client'

// A small accessible menu button: a trigger plus an anchored list of actions.
// Arrow keys / Home / End move between items, Escape closes and returns focus
// to the trigger, clicking outside closes. Key presses inside the menu don't
// reach page-level shortcuts (e.g. the lineup grid's position keys).

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import s from './Menu.module.css'

export type MenuEntry =
  | { kind: 'item'; label: string; sub?: string; onSelect: () => void; danger?: boolean; disabled?: boolean }
  | { kind: 'label'; label: string }
  | { kind: 'divider' }

export function MenuButton({
  label, icon, entries, align = 'end', triggerClassName,
}: {
  /** Accessible name of the trigger, e.g. "More lineup actions". */
  label: string
  icon: ReactNode
  entries: MenuEntry[]
  align?: 'start' | 'end'
  triggerClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const menuId = useId()

  const items = () =>
    Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])

  useEffect(() => {
    if (!open) return
    items()[0]?.focus()
    function onPointerDown(e: MouseEvent) {
      const t = e.target as Node
      if (!menuRef.current?.contains(t) && !triggerRef.current?.contains(t)) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    return () => document.removeEventListener('mousedown', onPointerDown)
  }, [open])

  function close(returnFocus: boolean) {
    setOpen(false)
    if (returnFocus) triggerRef.current?.focus()
  }

  function onMenuKeyDown(e: KeyboardEvent) {
    e.stopPropagation()
    const list = items()
    const i = list.indexOf(document.activeElement as HTMLButtonElement)
    const go = (n: number) => { e.preventDefault(); list[(n + list.length) % list.length]?.focus() }
    switch (e.key) {
      case 'Escape': e.preventDefault(); close(true); break
      case 'ArrowDown': go(i + 1); break
      case 'ArrowUp': go(i - 1); break
      case 'Home': go(0); break
      case 'End': go(list.length - 1); break
      case 'Tab': close(false); break
    }
  }

  return (
    <div className={s.wrap}>
      <button
        ref={triggerRef}
        type="button"
        className={triggerClassName}
        aria-label={label}
        title={label}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen(o => !o)}
        onKeyDown={e => {
          if (e.key === 'ArrowDown' && !open) { e.preventDefault(); e.stopPropagation(); setOpen(true) }
        }}
      >
        {icon}
      </button>
      {open && (
        <div
          ref={menuRef}
          id={menuId}
          role="menu"
          aria-label={label}
          className={`${s.menu} ${align === 'start' ? s.alignStart : s.alignEnd}`}
          onKeyDown={onMenuKeyDown}
        >
          {entries.map((entry, i) => {
            if (entry.kind === 'divider') return <div key={i} className={s.divider} role="separator" />
            if (entry.kind === 'label') return <div key={i} className={s.groupLabel} aria-hidden="true">{entry.label}</div>
            return (
              <button
                key={i}
                type="button"
                role="menuitem"
                disabled={entry.disabled}
                className={`${s.item} ${entry.danger ? s.danger : ''}`}
                onClick={() => { close(true); entry.onSelect() }}
              >
                <span className={s.itemLabel}>{entry.label}</span>
                {entry.sub && <span className={s.itemSub}>{entry.sub}</span>}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}
