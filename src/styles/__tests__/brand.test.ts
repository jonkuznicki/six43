import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { BRAND_COLORS, contrastRatio } from '../brand'

const root = join(__dirname, '..', '..', '..')
const read = (p: string) => readFileSync(join(root, p), 'utf8').replace(/\r\n/g, '\n')

describe('brand tokens', () => {
  it('uses the approved hex values', () => {
    expect(BRAND_COLORS).toEqual({
      forest: '#0B3D2E',
      cream: '#F7EAD2',
      clay: '#B23A2B',
      charcoal: '#2E2E2E',
    })
  })

  it('keeps brand.css in sync with brand.ts (hex and rgb triplets)', () => {
    const css = read('src/styles/brand.css')
    for (const [name, hex] of Object.entries(BRAND_COLORS)) {
      expect(css).toMatch(new RegExp(`--brand-${name}:\\s*${hex};`, 'i'))
      const rgb = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16)).join(', ')
      expect(css).toMatch(new RegExp(`--brand-${name}-rgb:\\s*${rgb};`))
    }
  })

  it('computes WCAG contrast correctly', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5)
    expect(contrastRatio('#777777', '#777777')).toBeCloseTo(1, 5)
    expect(contrastRatio(BRAND_COLORS.cream, BRAND_COLORS.forest)).toBeGreaterThan(7)
  })
})

describe('app theme is built on the brand', () => {
  // The app theme (globals.css) now uses the brand. These checks replace the
  // earlier byte-for-byte lock: what matters is that the tokens come from the
  // approved palette and that text stays readable (WCAG AA) in both themes.
  const css = read('src/app/globals.css')
  const block = (selector: string) => {
    const start = css.indexOf(selector)
    expect(start, selector).toBeGreaterThanOrEqual(0)
    return css.slice(start, css.indexOf('\n}', start))
  }
  const token = (body: string, name: string) => {
    const m = new RegExp(`${name}:\\s*(#[0-9A-Fa-f]{6})\\s*;`).exec(body)
    expect(m, name).not.toBeNull()
    return m![1].toUpperCase()
  }
  const dark = block(':root {\n  color-scheme: dark;')
  const light = block('html[data-theme="light"] {')

  it('globals.css still loads the brand tokens first', () => {
    expect(css.startsWith("@import '../styles/brand.css';\n")).toBe(true)
  })

  it('light theme: forest accent and primary, cream on forest, charcoal text', () => {
    expect(token(light, '--accent')).toBe(BRAND_COLORS.forest)
    expect(token(light, '--primary-bg')).toBe(BRAND_COLORS.forest)
    expect(token(light, '--primary-fg')).toBe(BRAND_COLORS.cream)
    expect(token(light, '--fg')).toBe(BRAND_COLORS.charcoal)
    expect(token(light, '--clay')).toBe(BRAND_COLORS.clay)
  })

  it('text and controls meet WCAG AA (4.5:1) in both themes', () => {
    for (const [name, theme] of [['dark', dark], ['light', light]] as const) {
      const surfaces = ['--bg', '--bg2', '--surface'].map(t => token(theme, t))
      for (const bg of surfaces) {
        expect(contrastRatio(token(theme, '--fg'), bg), `${name} --fg on ${bg}`).toBeGreaterThanOrEqual(4.5)
        expect(contrastRatio(token(theme, '--accent'), bg), `${name} --accent on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
      expect(contrastRatio(token(theme, '--primary-fg'), token(theme, '--primary-bg')), `${name} primary button`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token(theme, '--accent-text'), token(theme, '--accent')), `${name} accent button`).toBeGreaterThanOrEqual(4.5)
      expect(contrastRatio(token(theme, '--scoreboard-fg'), token(theme, '--scoreboard-bg')), `${name} scoreboard`).toBeGreaterThanOrEqual(4.5)
    }
    // Light status pills are solid colors: check each text/background pair.
    for (const tone of ['good', 'warn', 'bad', 'info', 'neutral']) {
      expect(contrastRatio(token(light, `--status-${tone}`), token(light, `--status-${tone}-bg`)), tone).toBeGreaterThanOrEqual(4.5)
    }
    for (const t of ['--fg-muted', '--fg-subtle']) {
      for (const bg of ['--bg', '--surface', '--nav-bg']) {
        expect(contrastRatio(token(light, t), token(light, bg)), `light ${t} on ${bg}`).toBeGreaterThanOrEqual(4.5)
      }
    }
  })
})

describe('brand files', () => {
  it('brand.css defines only new --brand-* / --font-* variables', () => {
    const css = read('src/styles/brand.css').replace(/\/\*[\s\S]*?\*\//g, '')
    const declared = Array.from(css.matchAll(/(--[a-z0-9-]+)\s*:/g), m => m[1])
    expect(declared.length).toBeGreaterThan(0)
    for (const v of declared) expect(v).toMatch(/^--(brand|font)-/)
  })

  it('tailwind maps brand colors to the CSS variables without replacing defaults', async () => {
    const config = (await import('../../../tailwind.config')).default as any
    expect(config.theme.colors).toBeUndefined()
    expect(config.theme.fontFamily).toBeUndefined()
    expect(config.theme.extend.colors.forest).toBe('rgba(var(--brand-forest-rgb), <alpha-value>)')
    expect(config.theme.extend.fontFamily.display).toEqual(['var(--font-display)'])
  })
})
