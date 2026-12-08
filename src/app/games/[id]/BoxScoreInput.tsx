'use client'

import { useState, useEffect, useRef } from 'react'
import { createClient } from '../../../lib/supabase'
import { describeChangeError } from '../../../lib/teamAccess'

// Scores stored in game.notes as JSON: {"_box":{"us":[...],"them":[...]}}
// We only read/write the _box key; other note content is preserved.

function readScores(notes: string | null, count: number): [number[], number[]] {
  const empty = () => Array(count).fill(null)
  try {
    const parsed = JSON.parse(notes ?? '{}')
    const us   = parsed._box?.us   ?? empty()
    const them = parsed._box?.them ?? empty()
    return [us, them]
  } catch { return [empty(), empty()] }
}

function writeScores(notes: string | null, us: (number|null)[], them: (number|null)[]): string {
  try {
    const parsed = JSON.parse(notes ?? '{}')
    parsed._box = { us, them }
    return JSON.stringify(parsed)
  } catch { return JSON.stringify({ _box: { us, them } }) }
}

export default function BoxScoreInput({
  gameId, notes, inningCount, teamName, opponent, location, onSaved, readOnly = false,
}: {
  gameId: string
  notes: string | null
  inningCount: number
  teamName: string
  opponent: string
  location?: string | null
  onSaved?: (newNotes: string) => void
  /** View-only coaches see the score but can't change it. */
  readOnly?: boolean
}) {
  const supabase = createClient()
  const innings = Array.from({ length: inningCount }, (_, i) => i)

  const [us, setUs]     = useState<(number|null)[]>(() => readScores(notes, inningCount)[0])
  const [them, setThem] = useState<(number|null)[]>(() => readScores(notes, inningCount)[1])
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  // Always hold the latest saved notes so concurrent writes (e.g. game notes textarea)
  // don't clobber each other's keys when we merge before saving.
  const notesRef = useRef<string | null>(notes)
  const [saveError, setSaveError] = useState<string | null>(null)

  // Re-init if inningCount changes
  useEffect(() => {
    const [initUs, initThem] = readScores(notesRef.current, inningCount)
    setUs(initUs)
    setThem(initThem)
  }, [inningCount])

  function scheduleSave(newUs: (number|null)[], newThem: (number|null)[]) {
    if (saveTimer.current) clearTimeout(saveTimer.current)
    saveTimer.current = setTimeout(async () => {
      const newNotes = writeScores(notesRef.current, newUs, newThem)
      notesRef.current = newNotes
      const { error } = await supabase.from('games').update({ notes: newNotes }).eq('id', gameId)
      if (error) { setSaveError(describeChangeError(error, 'The score')); return }
      setSaveError(null)
      onSaved?.(newNotes)
    }, 800)
  }

  function setUsInning(i: number, val: string) {
    if (readOnly) return
    const n = val === '' ? null : Math.max(0, Math.min(99, parseInt(val) || 0))
    const next = [...us]; next[i] = n; setUs(next); scheduleSave(next, them)
  }

  function setThemInning(i: number, val: string) {
    if (readOnly) return
    const n = val === '' ? null : Math.max(0, Math.min(99, parseInt(val) || 0))
    const next = [...them]; next[i] = n; setThem(next); scheduleSave(us, next)
  }

  const usTotal   = us.reduce<number>((a, v) => a + (v ?? 0), 0)
  const themTotal = them.reduce<number>((a, v) => a + (v ?? 0), 0)

  const cellW = 36
  const nameW = 100

  // Away team on top, home team on bottom (matches baseball convention)
  const isAway = location === 'Away'
  const topRow    = isAway
    ? { label: teamName, isUs: true,  values: us,   total: usTotal,   onChange: setUsInning }
    : { label: opponent, isUs: false, values: them, total: themTotal, onChange: setThemInning }
  const bottomRow = isAway
    ? { label: opponent, isUs: false, values: them, total: themTotal, onChange: setThemInning }
    : { label: teamName, isUs: true,  values: us,   total: usTotal,   onChange: setUsInning }

  return (
    <div style={{ marginTop: '1.25rem' }}>
      <div style={{ fontSize: '11px', fontWeight: 700, letterSpacing: '0.08em',
        textTransform: 'uppercase', color: `rgba(var(--fg-rgb), 0.35)`, marginBottom: '8px' }}>
        Score
      </div>

      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', marginBottom: '4px', paddingRight: '48px' }}>
        <div style={{ width: nameW, flexShrink: 0 }} />
        {innings.map(i => (
          <div key={i} style={{ width: cellW, flexShrink: 0, textAlign: 'center',
            fontSize: '10px', color: `rgba(var(--fg-rgb), 0.3)` }}>{i + 1}</div>
        ))}
        <div style={{ width: 42, flexShrink: 0, textAlign: 'center',
          fontSize: '10px', color: `rgba(var(--fg-rgb), 0.3)`, marginLeft: '4px' }}>R</div>
      </div>

      <ScoreRow
        label={topRow.label} us={topRow.isUs} innings={innings}
        values={topRow.values} total={topRow.total}
        nameW={nameW} cellW={cellW} onChange={topRow.onChange} readOnly={readOnly}
      />
      <ScoreRow
        label={bottomRow.label} us={bottomRow.isUs} innings={innings}
        values={bottomRow.values} total={bottomRow.total}
        nameW={nameW} cellW={cellW} onChange={bottomRow.onChange} readOnly={readOnly}
      />
      {saveError && (
        <div role="alert" style={{ fontSize: '12px', color: '#E87060', marginTop: '6px' }}>{saveError}</div>
      )}
    </div>
  )
}

function ScoreRow({ label, us, innings, values, total, nameW, cellW, onChange, readOnly }: {
  label: string; us?: boolean
  innings: number[]; values: (number|null)[]
  total: number; nameW: number; cellW: number
  onChange: (i: number, val: string) => void
  readOnly?: boolean
}) {
  return (
    <div style={{
      display: 'flex', alignItems: 'center', marginBottom: '4px',
      background: 'var(--bg-card)',
      border: '0.5px solid var(--border-subtle)',
      borderRadius: '6px', padding: '4px 0',
    }}>
      <div style={{
        width: nameW, flexShrink: 0, paddingLeft: '10px',
        fontSize: '12px', fontWeight: 600,
        color: us ? 'var(--fg)' : `rgba(var(--fg-rgb), 0.6)`,
        overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
      }}>{label}</div>

      {innings.map(i => (
        <div key={i} style={{ width: cellW, flexShrink: 0, display: 'flex', justifyContent: 'center' }}>
          <input
            type="text" inputMode="numeric" pattern="[0-9]*"
            value={values[i] ?? ''}
            onChange={e => onChange(i, e.target.value)}
            readOnly={readOnly}
            aria-readonly={readOnly || undefined}
            style={{
              width: '28px', height: '28px', textAlign: 'center',
              background: 'var(--bg-input)',
              border: '0.5px solid var(--border-md)',
              borderRadius: '4px', color: 'var(--fg)', fontSize: '13px',
              fontWeight: 600, padding: 0,
            }}
          />
        </div>
      ))}

      <div style={{
        width: 42, flexShrink: 0, textAlign: 'center', marginLeft: '4px',
        fontSize: '16px', fontWeight: 800,
        color: us ? 'var(--accent)' : `rgba(var(--fg-rgb), 0.5)`,
        borderLeft: '0.5px solid var(--border)',
        paddingLeft: '4px',
      }}>{total}</div>
    </div>
  )
}
