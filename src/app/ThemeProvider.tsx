'use client'

import { createContext, useContext, useEffect, useState } from 'react'
import { createClient } from '../lib/supabase'
import { bitter, inter } from '../styles/fonts'

type Theme = 'dark' | 'light'

/** Theme for anyone who hasn't chosen one. A saved choice (localStorage
 *  'six43-theme', or the account's user_metadata.theme) always wins. */
export const DEFAULT_THEME: Theme = 'light'
const STORAGE_KEY = 'six43-theme'

// Runs before the page paints. The root layout's head script applies a saved
// theme (and falls back to dark); this corrects only the no-saved-theme case,
// so there is no flash and saved dark/light choices are untouched.
const DEFAULT_THEME_SCRIPT =
  `try{if(!localStorage.getItem('${STORAGE_KEY}'))document.documentElement.setAttribute('data-theme','${DEFAULT_THEME}')}catch(e){}`

const ThemeCtx = createContext<{ theme: Theme; toggle: () => void }>({
  theme: DEFAULT_THEME,
  toggle: () => {},
})

export function useTheme() { return useContext(ThemeCtx) }

export default function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [theme, setTheme] = useState<Theme>(DEFAULT_THEME)

  useEffect(() => {
    async function init() {
      // Apply localStorage immediately to avoid flash
      const local = localStorage.getItem(STORAGE_KEY) as Theme | null
      const localTheme = local === 'dark' || local === 'light' ? local : DEFAULT_THEME
      setTheme(localTheme)
      document.documentElement.setAttribute('data-theme', localTheme)

      // Then check auth metadata — overrides localStorage so theme follows the user
      const supabase = createClient()
      const { data: { user } } = await supabase.auth.getUser()
      const authTheme = user?.user_metadata?.theme as Theme | undefined
      if (authTheme && authTheme !== localTheme) {
        setTheme(authTheme)
        localStorage.setItem('six43-theme', authTheme)
        document.documentElement.setAttribute('data-theme', authTheme)
      }
    }
    init()
  }, [])

  function toggle() {
    setTheme(prev => {
      const next = prev === 'dark' ? 'light' : 'dark'
      localStorage.setItem('six43-theme', next)
      document.documentElement.setAttribute('data-theme', next)
      // Persist to auth metadata (fire and forget — no need to await)
      const supabase = createClient()
      supabase.auth.updateUser({ data: { theme: next } })
      return next
    })
  }

  return (
    <ThemeCtx.Provider value={{ theme, toggle }}>
      <script dangerouslySetInnerHTML={{ __html: DEFAULT_THEME_SCRIPT }} />
      {/* Brand fonts (Inter UI, Bitter headings) for every screen. display:contents
          keeps this wrapper out of layout, so sidebar/content positioning is unchanged. */}
      <div className={`${bitter.variable} ${inter.variable} brand-fonts app-type`} style={{ display: 'contents' }}>
        {children}
      </div>
    </ThemeCtx.Provider>
  )
}
