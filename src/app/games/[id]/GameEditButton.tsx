'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '../../../lib/supabase'
import { describeChangeError } from '../../../lib/teamAccess'

const LOCATIONS = ['Home', 'Away', 'Neutral']

type GameFields = { opponent: string; game_date: string; game_time: string | null; location: string | null; innings_played: number }

/** Callers render this only for coaches who may edit the game; `canDelete`
 *  additionally offers Delete (owners, or editors on a placeholder game).
 *  `initiallyOpen` + `onClose` let a caller open the editor from its own
 *  control (e.g. a menu) and unmount it when it closes; `onSaved` receives
 *  the saved fields so a client-rendered page can update without a reload. */
export default function GameEditButton({ game, canDelete = true, initiallyOpen = false, onClose, onSaved, triggerClassName, triggerLabel = 'Edit' }: {
  game: any
  canDelete?: boolean
  /** Brand styling for the closed-state button (e.g. 'ui-btn ui-btn-secondary'); replaces the inline look. */
  triggerClassName?: string
  triggerLabel?: string
  initiallyOpen?: boolean
  onClose?: () => void
  onSaved?: (fields: GameFields) => void
}) {
  const supabase = createClient()
  const router = useRouter()
  const [open, setOpenState] = useState(initiallyOpen)
  const setOpen = (v: boolean) => { setOpenState(v); if (!v) onClose?.() }
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const [form, setForm] = useState({
    opponent:      game.opponent ?? '',
    game_date:     game.game_date ?? '',
    game_time:     game.game_time?.slice(0, 5) ?? '',
    location:      game.location ?? '',
    innings_played: String(game.innings_played ?? 6),
  })

  async function save() {
    if (!form.opponent.trim()) { setError('Opponent is required.'); return }
    if (!form.game_date)       { setError('Date is required.'); return }
    const inn = parseInt(form.innings_played)
    if (isNaN(inn) || inn < 1 || inn > 9) { setError('Innings must be 1–9.'); return }

    setSaving(true); setError('')
    const fields: GameFields = {
      opponent:      form.opponent.trim(),
      game_date:     form.game_date,
      game_time:     form.game_time || null,
      location:      form.location || null,
      innings_played: inn,
    }
    const { error: saveErr } = await supabase.from('games').update(fields).eq('id', game.id)

    setSaving(false)
    if (saveErr) { setError(describeChangeError(saveErr, 'The game')); return }
    onSaved?.(fields)
    setOpen(false)
    router.refresh()
  }

  async function deleteGame() {
    setDeleting(true); setError('')
    const { error: delErr } = await supabase.from('games').delete().eq('id', game.id)
    if (delErr) { setDeleting(false); setConfirmDelete(false); setError(describeChangeError(delErr, 'The game')); return }
    router.push('/games')
  }

  if (!open) return triggerClassName ? (
    <button type="button" onClick={() => setOpen(true)} className={triggerClassName}>{triggerLabel}</button>
  ) : (
    <button onClick={() => setOpen(true)} style={{
      fontSize: '12px', padding: '3px 10px', borderRadius: '4px',
      border: '0.5px solid var(--border-strong)', background: 'transparent',
      color: `rgba(var(--fg-rgb), 0.45)`, cursor: 'pointer',
    }}>Edit</button>
  )

  return (
    <div onClick={() => setOpen(false)} style={{
      position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)',
      display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 200,
    }}>
      <div role="dialog" aria-modal="true" aria-label="Edit game" onClick={e => e.stopPropagation()} style={{
        background: 'var(--bg2)', borderRadius: '16px 16px 0 0', padding: '1.5rem',
        width: '100%', maxWidth: '480px', border: '0.5px solid var(--border)',
        maxHeight: '90vh', overflowY: 'auto',
      }}>
        <div style={{ fontSize: '16px', fontWeight: 700, marginBottom: '1.25rem', color: 'var(--fg)' }}>Edit game</div>

        {error && (
          <div style={{ fontSize: '12px', color: 'var(--status-bad)', background: 'rgba(192,57,43,0.15)',
            border: '0.5px solid rgba(192,57,43,0.3)', borderRadius: '6px',
            padding: '8px 12px', marginBottom: '12px' }}>{error}</div>
        )}

        <Label text="Opponent">
          <input value={form.opponent} onChange={e => setForm(f => ({ ...f, opponent: e.target.value }))}
            placeholder="Tigers" style={inp} />
        </Label>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', margin: '10px 0' }}>
          <Label text="Date">
            <input type="date" value={form.game_date}
              onChange={e => setForm(f => ({ ...f, game_date: e.target.value }))} style={inp} />
          </Label>
          <Label text="Time">
            <input type="time" value={form.game_time}
              onChange={e => setForm(f => ({ ...f, game_time: e.target.value }))} style={inp} />
          </Label>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px', marginBottom: '16px' }}>
          <Label text="Location">
            <select value={form.location} onChange={e => setForm(f => ({ ...f, location: e.target.value }))} style={inp}>
              <option value="">—</option>
              {LOCATIONS.map(l => <option key={l} value={l}>{l}</option>)}
            </select>
          </Label>
          <Label text="Innings">
            <input type="number" min={1} max={9} value={form.innings_played}
              onChange={e => setForm(f => ({ ...f, innings_played: e.target.value }))} style={inp} />
          </Label>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button onClick={() => setOpen(false)} style={{
            flex: 1, padding: '11px', borderRadius: '6px',
            border: '0.5px solid var(--border-strong)', background: 'transparent',
            color: `rgba(var(--fg-rgb), 0.6)`, fontSize: '13px', cursor: 'pointer',
          }}>Cancel</button>
          <button onClick={save} disabled={saving} style={{
            flex: 2, padding: '11px', borderRadius: '6px', border: 'none',
            background: 'var(--accent)', color: 'var(--accent-text)', fontSize: '13px', fontWeight: 700,
            cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1,
          }}>{saving ? 'Saving…' : 'Save changes'}</button>
        </div>

        {/* Delete */}
        {!canDelete ? null : !confirmDelete ? (
          <button onClick={() => setConfirmDelete(true)} style={{
            width: '100%', marginTop: '12px', padding: '10px',
            background: 'transparent', border: 'none',
            color: `rgba(var(--fg-rgb), 0.25)`, fontSize: '12px',
            cursor: 'pointer', textAlign: 'center',
          }}>
            Delete game
          </button>
        ) : (
          <div style={{
            marginTop: '12px', padding: '12px',
            background: 'rgba(192,57,43,0.08)',
            border: '0.5px solid rgba(192,57,43,0.25)',
            borderRadius: '8px', textAlign: 'center',
          }}>
            <div style={{ fontSize: '13px', color: 'var(--status-bad)', marginBottom: '10px' }}>
              Delete this game? This cannot be undone.
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <button onClick={() => setConfirmDelete(false)} style={{
                flex: 1, padding: '9px', borderRadius: '6px',
                border: '0.5px solid var(--border-strong)', background: 'transparent',
                color: `rgba(var(--fg-rgb), 0.6)`, fontSize: '12px', cursor: 'pointer',
              }}>Cancel</button>
              <button onClick={deleteGame} disabled={deleting} style={{
                flex: 1, padding: '9px', borderRadius: '6px', border: 'none',
                background: '#C0392B', color: 'white', fontSize: '12px', fontWeight: 700,
                cursor: deleting ? 'not-allowed' : 'pointer', opacity: deleting ? 0.7 : 1,
              }}>{deleting ? 'Deleting…' : 'Yes, delete'}</button>
            </div>
          </div>
        )}
      </div>
    </div>
  )
}

function Label({ text, children }: { text: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: '12px', fontWeight: 600, color: 'var(--fg-muted)', marginBottom: '4px' }}>{text}</div>
      {children}
    </div>
  )
}

const inp: React.CSSProperties = {
  width: '100%', padding: '9px 10px', borderRadius: '6px',
  border: '0.5px solid var(--border-md)',
  background: 'var(--bg-input)', color: 'var(--fg)',
  fontSize: '13px', boxSizing: 'border-box',
}
