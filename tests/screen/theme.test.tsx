// @vitest-environment jsdom
/**
 * Theme default: new users start in light mode; any saved choice (this
 * browser's, or the one stored on the account) is kept, including dark.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import { installLocalStorage } from './fakeSupabase'

installLocalStorage()

const account: { theme?: string } = {}
vi.mock('../../src/lib/supabase', () => ({
  createClient: () => ({
    auth: {
      getUser: async () => ({ data: { user: { id: 'u1', user_metadata: account.theme ? { theme: account.theme } : {} } } }),
      updateUser: vi.fn(async () => ({ data: null, error: null })),
    },
  }),
}))

import ThemeProvider, { DEFAULT_THEME, useTheme } from '../../src/app/ThemeProvider'

function Probe() { const { theme } = useTheme(); return <span data-testid="theme">{theme}</span> }
const html = () => document.documentElement.getAttribute('data-theme')

beforeEach(() => {
  localStorage.clear(); delete account.theme
  document.documentElement.setAttribute('data-theme', 'dark')   // what layout.tsx's head script applies when nothing is saved
})
afterEach(() => cleanup())

describe('theme default', () => {
  it('is light', () => expect(DEFAULT_THEME).toBe('light'))

  it('new user (nothing saved anywhere): light', async () => {
    render(<ThemeProvider><Probe /></ThemeProvider>)
    await waitFor(() => expect(html()).toBe('light'))
    expect(screen.getByTestId('theme').textContent).toBe('light')
    expect(localStorage.getItem('six43-theme')).toBeNull()                   // not saved until they choose
  })

  it('a saved dark choice in this browser stays dark', async () => {
    localStorage.setItem('six43-theme', 'dark')
    render(<ThemeProvider><Probe /></ThemeProvider>)
    await waitFor(() => expect(screen.getByTestId('theme').textContent).toBe('dark'))
    expect(html()).toBe('dark')
  })

  it('a dark choice saved on the account wins on a new browser', async () => {
    account.theme = 'dark'
    render(<ThemeProvider><Probe /></ThemeProvider>)
    await waitFor(() => expect(html()).toBe('dark'))
    expect(screen.getByTestId('theme').textContent).toBe('dark')
    expect(localStorage.getItem('six43-theme')).toBe('dark')
  })

  it('the pre-paint script only fills in the default when nothing is saved', () => {
    const { container } = render(<ThemeProvider><Probe /></ThemeProvider>)
    const script = container.querySelector('script')!.textContent!
    localStorage.setItem('six43-theme', 'dark'); document.documentElement.setAttribute('data-theme', 'dark')
    new Function(script)()
    expect(html()).toBe('dark')
    localStorage.clear()
    new Function(script)()
    expect(html()).toBe('light')
  })
})
