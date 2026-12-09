'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useTheme } from './ThemeProvider'
import { ThemedWordmark, shellStyles as s } from '../components/shell/Shell'
import { ExternalIcon, MoonIcon, SunIcon } from '../components/ui/icons'

const HIDDEN_PATHS = ['/', '/login']
const HIDDEN_SEGMENTS = ['/checkin', '/evalform', '/score', '/enter']

export default function AppHeader() {
  const pathname = usePathname()
  const { theme, toggle } = useTheme()

  if (HIDDEN_PATHS.includes(pathname)) return null
  if (HIDDEN_SEGMENTS.some(seg => pathname.includes(seg))) return null

  return (
    <header className={`app-header ${s.mHeader}`}>
      <Link href="/dashboard" aria-label="Six43 home" style={{ display: 'inline-flex', textDecoration: 'none' }}>
        <ThemedWordmark variant="compact" height={26} />
      </Link>

      <div className={s.mHeaderActions}>
        <Link href="/" className={s.mIconBtn}>
          <ExternalIcon size={16} />
          <span>Site</span>
        </Link>
        <button
          type="button"
          onClick={toggle}
          className={s.mIconBtn}
          aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
          title="Toggle theme"
        >
          {theme === 'dark' ? <SunIcon size={20} /> : <MoonIcon size={20} />}
        </button>
      </div>
    </header>
  )
}
