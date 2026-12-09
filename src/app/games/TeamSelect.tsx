'use client'

import { useRouter } from 'next/navigation'
import { setSelectedTeamId } from '../../lib/selectedTeam'

export default function TeamSelect({
  teams,
  selectedTeamId,
  basePath = '/games',
  className,
}: {
  teams: { id: string; name: string }[]
  selectedTeamId: string | null
  basePath?: string
  /** When given (e.g. 'ui-select'), replaces the default inline look. */
  className?: string
}) {
  const router = useRouter()

  if (teams.length <= 1) return null

  return (
    <select
      aria-label="Team"
      className={className}
      value={selectedTeamId ?? ''}
      onChange={e => {
        setSelectedTeamId(e.target.value)
        router.push(`${basePath}?teamId=${e.target.value}`)
      }}
      style={className ? { width: '100%' } : {
        width: '100%', padding: '9px 12px', borderRadius: '8px',
        border: '0.5px solid var(--border-md)',
        background: 'var(--bg-card)', color: 'var(--fg)',
        fontSize: '14px', fontWeight: 600, cursor: 'pointer',
        marginBottom: '1.25rem',
      }}
    >
      {teams.map(t => (
        <option key={t.id} value={t.id}>{t.name}</option>
      ))}
    </select>
  )
}
