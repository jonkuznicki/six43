'use client'

// Confirmation for a destructive action (clear a lineup, delete a game).
// Focus starts on Cancel, Escape cancels, Tab stays inside the dialog, and
// key presses don't reach page-level shortcuts while it's open.

import { useEffect, useId, useRef, type KeyboardEvent } from 'react'
import s from './ConfirmDialog.module.css'

export function ConfirmDialog({
  title, body, confirmLabel, busyLabel, busy = false, danger = false, error, onConfirm, onCancel,
}: {
  title: string
  body: string
  confirmLabel: string
  busyLabel?: string
  busy?: boolean
  danger?: boolean
  /** Shown when the action failed (e.g. refused by the database). */
  error?: string | null
  onConfirm: () => void
  onCancel: () => void
}) {
  const titleId = useId()
  const bodyId = useId()
  const dialogRef = useRef<HTMLDivElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    cancelRef.current?.focus()
    return () => { previous?.focus?.() }
  }, [])

  function onKeyDown(e: KeyboardEvent) {
    e.stopPropagation()
    if (e.key === 'Escape') { e.preventDefault(); if (!busy) onCancel(); return }
    if (e.key === 'Tab') {
      const f = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? [])
      if (!f.length) return
      const i = f.indexOf(document.activeElement as HTMLElement)
      const next = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i === f.length - 1 ? 0 : i + 1)
      e.preventDefault()
      f[next].focus()
    }
  }

  return (
    <div className={s.backdrop} onMouseDown={() => { if (!busy) onCancel() }}>
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={bodyId}
        className={s.dialog}
        onMouseDown={e => e.stopPropagation()}
        onKeyDown={onKeyDown}
      >
        <h2 id={titleId} className={s.title}>{title}</h2>
        <p id={bodyId} className={s.body}>{body}</p>
        {error && <p role="alert" className={s.error}>{error}</p>}
        <div className={s.actions}>
          <button ref={cancelRef} type="button" className={s.cancel} onClick={onCancel} disabled={busy}>
            Cancel
          </button>
          <button type="button" className={`${s.confirm} ${danger ? s.danger : ''}`} onClick={onConfirm} disabled={busy}>
            {busy && busyLabel ? busyLabel : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  )
}
