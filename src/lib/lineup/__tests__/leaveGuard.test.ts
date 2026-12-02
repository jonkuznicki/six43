// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest'
import { guardedHref, OWN_LEAVE_ATTR } from '../leaveGuard'

const ORIGIN = window.location.origin

function link(attrs: Record<string, string>, inner = false) {
  const a = document.createElement('a')
  for (const [k, v] of Object.entries(attrs)) a.setAttribute(k, v)
  document.body.appendChild(a)
  if (!inner) return a
  const span = document.createElement('span') // click lands on a child, like an icon
  a.appendChild(span)
  return span
}

function click(target: Element, init: MouseEventInit = {}) {
  const e = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, ...init })
  Object.defineProperty(e, 'target', { value: target })
  return e
}

afterEach(() => { document.body.innerHTML = '' })

describe('guardedHref: which link clicks wait for pending saves', () => {
  it('holds a plain left-click on an internal link (path, query and hash kept)', () => {
    expect(guardedHref(click(link({ href: '/pitching' })), ORIGIN)).toBe('/pitching')
    expect(guardedHref(click(link({ href: '/roster?team=1#top' })), ORIGIN)).toBe('/roster?team=1#top')
    expect(guardedHref(click(link({ href: `${ORIGIN}/fairness` })), ORIGIN)).toBe('/fairness')
  })

  it('holds a click on an element inside the link (icon / label)', () => {
    expect(guardedHref(click(link({ href: '/depth-chart' }, true)), ORIGIN)).toBe('/depth-chart')
  })

  it.each([
    ['⌘ (meta)', { metaKey: true }],
    ['Ctrl', { ctrlKey: true }],
    ['Shift', { shiftKey: true }],
    ['Alt', { altKey: true }],
    ['middle button', { button: 1 }],
  ])('ignores %s clicks (new tab / window / download)', (_label, init) => {
    expect(guardedHref(click(link({ href: '/pitching' }), init), ORIGIN)).toBeNull()
  })

  it('ignores links that open elsewhere: target=_blank (Print), download, external', () => {
    expect(guardedHref(click(link({ href: '/games/g/print', target: '_blank' })), ORIGIN)).toBeNull()
    expect(guardedHref(click(link({ href: '/export.csv', download: '' })), ORIGIN)).toBeNull()
    expect(guardedHref(click(link({ href: 'https://example.com/x' })), ORIGIN)).toBeNull()
    expect(guardedHref(click(link({ href: 'mailto:coach@example.test' })), ORIGIN)).toBeNull()
  })

  it('still holds target=_self links', () => {
    expect(guardedHref(click(link({ href: '/roster', target: '_self' })), ORIGIN)).toBe('/roster')
  })

  it('ignores in-page #hash links on the current page', () => {
    expect(guardedHref(click(link({ href: '#notes' })), ORIGIN)).toBeNull()
  })

  it("ignores the builder's own exit links (they already wait, and Play Game saves the status)", () => {
    expect(guardedHref(click(link({ href: '/games', [OWN_LEAVE_ATTR]: 'page' })), ORIGIN)).toBeNull()
  })

  it('ignores clicks that are not on a link, or already handled', () => {
    const div = document.createElement('div'); document.body.appendChild(div)
    expect(guardedHref(click(div), ORIGIN)).toBeNull()
    const e = click(link({ href: '/pitching' })); e.preventDefault()
    expect(guardedHref(e, ORIGIN)).toBeNull()
  })
})
