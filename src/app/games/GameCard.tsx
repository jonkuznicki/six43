'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createClient } from '../../lib/supabase'
import { formatTime } from '../../lib/formatTime'
import { parseScore } from '../../lib/parseScore'
import { canDeleteGame, canEditGames, describeChangeError, type TeamRole } from '../../lib/teamAccess'
import { ClipboardIcon, PrintIcon } from '../../components/ui/icons'
import css from './games.module.css'

function writeScore(notes: string | null, us: number, them: number): string {
  try {
    const p = JSON.parse(notes ?? '{}')
    p._score = { us, them }
    return JSON.stringify(p)
  } catch { return JSON.stringify({ _score: { us, them } }) }
}

const STATUS: Record<string, { tone: string; label: string }> = {
  scheduled:    { tone: 'neutral', label: 'Scheduled' },
  lineup_ready: { tone: 'info',    label: 'Lineup Ready' },
  in_progress:  { tone: 'warn',    label: 'Live' },
  final:        { tone: 'good',    label: 'Final' },
}

export default function GameCard({ game, teamName, role }: { game: any; teamName: string; role: TeamRole | null }) {
  const supabase = createClient()
  const router = useRouter()
  const canEdit   = canEditGames(role)
  const canDelete = canDeleteGame(role, game)
  const [actionError, setActionError] = useState<string | null>(null)
  const [notes, setNotes]             = useState<string | null>(game.notes)
  const [status, setStatus]           = useState<string>(game.status)
  const [showScore, setShowScore]     = useState(false)
  const [showMenu, setShowMenu]       = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleting, setDeleting]       = useState(false)
  const [usScore, setUsScore]         = useState('')
  const [themScore, setThemScore]     = useState('')
  const [saving, setSaving]           = useState(false)

  const score = parseScore(notes)
  const sc = STATUS[status] ?? STATUS.scheduled

  const date = new Date(game.game_date + 'T12:00:00')
  const formatted = date.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' })
  const chipMonth = date.toLocaleDateString('en-US', { month: 'short' })

  const isFinished = status === 'final' || status === 'in_progress'
  const lineupHref = `/games/${game.id}/lineup`
  const lineupLabel = status === 'lineup_ready' ? 'View lineup' : 'Lineup'

  function openScore() {
    if (!canEdit) return
    setUsScore(score != null ? String(score.us) : '')
    setThemScore(score != null ? String(score.them) : '')
    setActionError(null)
    setShowScore(true)
  }

  function openMenu() {
    setConfirmDelete(false)
    setActionError(null)
    setShowMenu(true)
  }

  async function saveScore() {
    const us   = parseInt(usScore)   || 0
    const them = parseInt(themScore) || 0
    setSaving(true)
    setActionError(null)
    const newNotes = writeScore(notes, us, them)
    const { error } = await supabase.from('games').update({ notes: newNotes, status: 'final' }).eq('id', game.id)
    setSaving(false)
    if (error) { setActionError(describeChangeError(error, 'The score')); return }
    setNotes(newNotes)
    setStatus('final')
    setShowScore(false)
  }

  async function deleteGame() {
    setDeleting(true)
    setActionError(null)
    const { error } = await supabase.from('games').delete().eq('id', game.id)
    if (error) { setDeleting(false); setActionError(describeChangeError(error, 'The game')); return }
    router.refresh()
  }

  const isFinal       = status === 'final'
  const isUpcoming    = !isFinal
  const isPlaceholder = !!game.is_placeholder
  const today         = new Date().toISOString().split('T')[0]
  const isStale       = isPlaceholder && game.game_date < today

  return (
    <>
      <div style={{
        background: 'var(--surface)',
        border: isPlaceholder
          ? `1px dashed ${isStale ? 'var(--status-bad)' : 'var(--border-strong)'}`
          : '1px solid var(--border)',
        boxShadow: isPlaceholder ? 'none' : 'var(--shadow-card)',
        borderRadius: '14px', marginBottom: '8px', display: 'flex', overflow: 'hidden',
      }}>
        {/* Main card area */}
        <Link href={`/games/${game.id}/lineup`} style={{ textDecoration: 'none', flex: 1, minWidth: 0, padding: '12px 12px 12px 12px', color: 'var(--fg)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px' }}>
            <span className={css.dateChip} aria-hidden="true">
              <span className={css.chipMonth}>{chipMonth}</span>
              <span className={css.chipDay}>{date.getDate()}</span>
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px', flexWrap: 'wrap' }}>
                <span style={{ fontSize: '16px', fontWeight: isUpcoming ? 600 : 500, color: isUpcoming ? 'var(--fg)' : 'var(--fg-muted)', lineHeight: 1.25 }}>
                  {isPlaceholder ? game.opponent : `vs ${game.opponent}`}
                </span>
                {isPlaceholder && (
                  <span style={{
                    fontSize: '10px', fontWeight: 700, padding: '2px 6px', borderRadius: '20px',
                    background: isStale ? 'var(--status-bad-bg)' : 'var(--status-neutral-bg)',
                    color: isStale ? 'var(--status-bad)' : 'var(--status-neutral)',
                  }}>
                    {isStale ? 'Needs swap' : 'TBD'}
                  </span>
                )}
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                {!isPlaceholder && (
                  <span className="ui-pill" data-tone={sc.tone} style={{ padding: '1px 8px', fontSize: '11px', flexShrink: 0 }}>
                    {sc.label}
                  </span>
                )}
                <span style={{ fontSize: '13px', color: 'var(--fg-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {[date.toLocaleDateString('en-US', { weekday: 'short' }), game.game_time ? formatTime(game.game_time) : null, game.location || null].filter(Boolean).join(' · ')}
                </span>
              </div>
            </div>
          </div>
        </Link>

        {/* ⋯ menu button */}
        <button onClick={openMenu} style={{
          flexShrink: 0, width: '36px',
          border: 'none', borderLeft: '0.5px solid var(--border-subtle)',
          background: 'transparent', cursor: 'pointer',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          color: 'var(--fg-muted)', fontSize: '16px', padding: 0,
          letterSpacing: '1px',
        }} aria-label={`More actions: vs ${game.opponent}`}>
          ···
        </button>

        {/* Print shortcut — visible directly for lineup_ready games */}
        {status === 'lineup_ready' && (
          <Link
            href={`/games/${game.id}/print`}
            target="_blank"
            rel="noopener noreferrer"
            onClick={e => e.stopPropagation()}
            style={{
              flexShrink: 0, width: '36px', textDecoration: 'none',
              borderLeft: '0.5px solid var(--border-subtle)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              color: 'var(--fg-muted)', fontSize: '15px',
            }}
            title="Print lineup"
            aria-label="Print lineup"
          >
            <PrintIcon size={18} />
          </Link>
        )}

        {/* Right action: score (finished) or lineup (upcoming) */}
        {isFinished ? (
          <button onClick={openScore} disabled={!canEdit} style={{
            flexShrink: 0, width: '72px',
            border: 'none', borderLeft: '0.5px solid var(--border-subtle)',
            background: score != null ? 'var(--status-good-bg)' : 'transparent',
            cursor: canEdit ? 'pointer' : 'default', display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', gap: '2px', padding: 0,
          }}>
            {score != null ? (
              <>
                <div style={{ fontSize: '17px', fontWeight: 800, color: 'var(--fg)', lineHeight: 1 }}>
                  {score.us}–{score.them}
                </div>
                <div style={{ fontSize: '10px', color: 'var(--fg-muted)',
                  textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  score
                </div>
              </>
            ) : (
              <div style={{ fontSize: '11px', color: 'var(--fg-muted)',
                textAlign: 'center', lineHeight: 1.35, padding: '0 8px' }}>
                {canEdit ? <>Add<br />score</> : 'No score'}
              </div>
            )}
          </button>
        ) : (
          <Link href={lineupHref} style={{
            flexShrink: 0, width: '72px', textDecoration: 'none',
            borderLeft: '0.5px solid var(--border-subtle)',
            background: status === 'lineup_ready' ? 'var(--status-info-bg)' : 'transparent',
            display: 'flex', flexDirection: 'column',
            alignItems: 'center', justifyContent: 'center', gap: '3px', padding: 0,
          }}>
            <div style={{ fontSize: '18px', lineHeight: 1, color: status === 'lineup_ready' ? 'var(--status-info)' : 'var(--accent)' }} aria-hidden="true">
              {status === 'lineup_ready' ? '✓' : <ClipboardIcon size={20} />}
            </div>
            <div style={{ fontSize: '11px',
              color: status === 'lineup_ready' ? 'var(--status-info)' : 'var(--accent)',
              fontWeight: 600, textAlign: 'center', lineHeight: 1.3 }}>
              {lineupLabel}
            </div>
          </Link>
        )}
      </div>

      {/* ⋯ action sheet */}
      {showMenu && (
        <div onClick={() => setShowMenu(false)} style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)',
          display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 200,
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: 'var(--bg2)', borderRadius: '16px 16px 0 0',
            padding: '1.25rem 1rem 2.5rem', width: '100%', maxWidth: '480px',
            border: '0.5px solid var(--border)',
          }}>
            <div style={{ fontSize: '15px', fontWeight: 700, marginBottom: '2px' }}>
              vs {game.opponent}
            </div>
            <div style={{ fontSize: '12px', color: `rgba(var(--fg-rgb), 0.4)`, marginBottom: '1.25rem' }}>
              {formatted}
            </div>

            {/* Actions */}
            <Link href={`/games/${game.id}/lineup`} style={{ textDecoration: 'none', display: 'block', marginBottom: '8px' }}>
              <div style={{
                padding: '12px 14px', borderRadius: '8px',
                border: '0.5px solid var(--border-md)', background: 'transparent',
                fontSize: '14px', color: 'var(--fg)',
              }}>
                Open Lineup →
              </div>
            </Link>

            {!isFinished && (
              <Link href={lineupHref} style={{ textDecoration: 'none', display: 'block', marginBottom: '8px' }}>
                <div style={{
                  padding: '12px 14px', borderRadius: '8px',
                  border: '0.5px solid var(--border-md)', background: 'transparent',
                  fontSize: '14px', color: 'var(--fg)',
                }}>
                  {lineupLabel} →
                </div>
              </Link>
            )}

            {status === 'lineup_ready' && (
              <>
                <Link
                  href={`/games/${game.id}/print`}
                  target="_blank"
                  rel="noopener noreferrer"
                  style={{ textDecoration: 'none', display: 'block', marginBottom: '8px' }}
                >
                  <div style={{
                    padding: '12px 14px', borderRadius: '8px',
                    border: '0.5px solid var(--border-md)', background: 'transparent',
                    fontSize: '14px', color: 'var(--fg)',
                  }}>
                    🖨 Print lineup + exchange card →
                  </div>
                </Link>
              </>
            )}

            {actionError && (
              <div role="alert" style={{ fontSize: '13px', color: 'var(--status-bad)', marginBottom: '8px' }}>{actionError}</div>
            )}

            {!canDelete ? null : !confirmDelete ? (
              <button onClick={() => setConfirmDelete(true)} style={{
                width: '100%', padding: '12px 14px', borderRadius: '8px',
                border: '1px solid var(--status-bad)', background: 'var(--status-bad-bg)',
                color: 'var(--status-bad)', fontSize: '14px', cursor: 'pointer', textAlign: 'left',
              }}>
                Delete game
              </button>
            ) : (
              <div style={{
                padding: '12px 14px', borderRadius: '8px',
                background: 'var(--status-bad-bg)', border: '1px solid var(--status-bad)',
              }}>
                <div style={{ fontSize: '13px', color: 'var(--status-bad)', marginBottom: '10px' }}>
                  Delete this game? This cannot be undone.
                </div>
                <div style={{ display: 'flex', gap: '8px' }}>
                  <button onClick={() => setConfirmDelete(false)} style={{
                    flex: 1, padding: '9px', borderRadius: '6px',
                    border: '0.5px solid var(--border-strong)', background: 'transparent',
                    color: `rgba(var(--fg-rgb), 0.6)`, fontSize: '13px', cursor: 'pointer',
                  }}>Cancel</button>
                  <button onClick={deleteGame} disabled={deleting} style={{
                    flex: 1, padding: '9px', borderRadius: '6px', border: 'none',
                    background: 'var(--status-bad)', color: 'var(--bg2)', fontSize: '13px', fontWeight: 700,
                    cursor: deleting ? 'not-allowed' : 'pointer', opacity: deleting ? 0.7 : 1,
                  }}>{deleting ? 'Deleting…' : 'Yes, delete'}</button>
                </div>
              </div>
            )}

            <button onClick={() => setShowMenu(false)} style={{
              width: '100%', marginTop: '10px', padding: '11px',
              border: '0.5px solid var(--border-strong)', borderRadius: '8px',
              background: 'transparent', color: `rgba(var(--fg-rgb), 0.5)`,
              fontSize: '13px', cursor: 'pointer',
            }}>Cancel</button>
          </div>
        </div>
      )}

      {/* Quick score sheet */}
      {showScore && (
        <div onClick={() => setShowScore(false)} style={{
          position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.55)',
          display: 'flex', alignItems: 'flex-end', justifyContent: 'center', zIndex: 200,
        }}>
          <div onClick={e => e.stopPropagation()} style={{
            background: 'var(--bg2)', borderRadius: '16px 16px 0 0',
            padding: '1.25rem 1rem 2.5rem', width: '100%', maxWidth: '480px',
            border: '0.5px solid var(--border)',
          }}>
            <div style={{ fontSize: '16px', fontWeight: 700, marginBottom: '2px' }}>Quick score</div>
            <div style={{ fontSize: '12px', color: `rgba(var(--fg-rgb), 0.4)`, marginBottom: '1.5rem' }}>
              vs {game.opponent} · {formatted}
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '12px', marginBottom: '1.5rem' }}>
              {([
                { label: teamName, value: usScore,   set: setUsScore },
                { label: game.opponent, value: themScore, set: setThemScore },
              ] as const).map(({ label, value, set }) => (
                <div key={label}>
                  <div style={{ fontSize: '12px', color: `rgba(var(--fg-rgb), 0.45)`,
                    marginBottom: '6px', textAlign: 'center', fontWeight: 500 }}>
                    {label}
                  </div>
                  <input
                    type="text" inputMode="numeric" pattern="[0-9]*"
                    value={value}
                    onChange={e => set(e.target.value.replace(/\D/g, ''))}
                    placeholder="0"
                    style={{
                      width: '100%', padding: '14px 0', textAlign: 'center',
                      fontSize: '36px', fontWeight: 800,
                      background: 'var(--bg-input)', color: 'var(--fg)',
                      border: '0.5px solid var(--border-md)', borderRadius: '8px',
                      boxSizing: 'border-box',
                    }}
                  />
                </div>
              ))}
            </div>

            {actionError && (
              <div role="alert" style={{ fontSize: '13px', color: 'var(--status-bad)', marginBottom: '10px' }}>{actionError}</div>
            )}
            <div style={{ display: 'flex', gap: '8px' }}>
              <button onClick={() => setShowScore(false)} style={{
                flex: 1, padding: '12px', borderRadius: '6px',
                border: '0.5px solid var(--border-strong)', background: 'transparent',
                color: `rgba(var(--fg-rgb), 0.6)`, fontSize: '13px', cursor: 'pointer',
              }}>Cancel</button>
              <button onClick={saveScore} disabled={saving} style={{
                flex: 2, padding: '12px', borderRadius: '6px', border: 'none',
                background: 'var(--accent)', color: 'var(--accent-text)',
                fontSize: '13px', fontWeight: 700,
                cursor: saving ? 'not-allowed' : 'pointer', opacity: saving ? 0.7 : 1,
              }}>{saving ? 'Saving…' : 'Save & mark final'}</button>
            </div>
          </div>
        </div>
      )}
    </>
  )
}
