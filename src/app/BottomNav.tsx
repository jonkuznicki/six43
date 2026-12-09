'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { BOTTOM_NAV, isActive, shellStyles as s } from '../components/shell/Shell'

export default function BottomNav() {
  const pathname = usePathname()

  // Hide on login, root, and standalone tryout pages (mobile scoring/checkin)
  if (pathname === '/login' || pathname === '/') return null
  const STANDALONE = ['/checkin', '/evalform', '/score', '/enter']
  if (STANDALONE.some(seg => pathname.includes(seg))) return null

  return (
    <nav className={`bottom-nav ${s.bottomNav}`} aria-label="Main">
      {BOTTOM_NAV.map(tab => {
        const Icon = tab.icon
        return (
          <Link
            key={tab.href}
            href={tab.href}
            className={s.bottomItem}
            aria-current={isActive(pathname, tab.href) ? 'page' : undefined}
          >
            <span className={s.bottomIcon}><Icon size={22} /></span>
            <span>{tab.short}</span>
          </Link>
        )
      })}
    </nav>
  )
}
