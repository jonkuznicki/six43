/**
 * Pending-save protection for links OUTSIDE the lineup builder's own controls:
 * the game sidebar, the phone bottom navigation, and any other in-app link.
 *
 * While the builder has unsaved changes, a plain left-click on an internal
 * link is held, pending saves are flushed, and only then does navigation
 * continue. If saving fails, the coach stays on the page and the builder
 * shows its usual "not saved" message with Retry.
 *
 * Deliberately NOT intercepted (the browser or the link handles them as usual):
 *  - clicks while nothing is pending (navigation is untouched)
 *  - modifier-key / middle clicks (open in new tab/window)
 *  - links with a target (e.g. Print, which opens a new tab) or `download`
 *  - external links and in-page #hash links
 *  - the builder's own exit links, marked with data-leave-handler="page",
 *    which already wait for saves (and Play Game also saves the game status)
 *
 * Not covered (documented limitation): browser Back/Forward. The Next.js App
 * Router offers no supported way to hold a history navigation. There, the
 * builder starts saving immediately as it unmounts (PR #3) and a full page
 * unload still triggers the browser's "Leave site?" prompt.
 */

import { useEffect, useRef } from 'react'
import { saveThenNavigate, type LeaveResult } from './navigation'

export const OWN_LEAVE_ATTR = 'data-leave-handler'

/**
 * The in-app destination (path + query + hash) if this click should wait for
 * pending saves, otherwise null.
 */
export function guardedHref(e: MouseEvent, origin: string): string | null {
  if (e.defaultPrevented || e.button !== 0) return null
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return null
  const target = e.target as Element | null
  const anchor = target && typeof target.closest === 'function'
    ? (target.closest('a[href]') as HTMLAnchorElement | null)
    : null
  if (!anchor) return null
  if (anchor.hasAttribute(OWN_LEAVE_ATTR)) return null
  const t = anchor.getAttribute('target')
  if (t && t !== '_self') return null
  if (anchor.hasAttribute('download')) return null

  let url: URL
  try { url = new URL(anchor.getAttribute('href')!, origin + window.location.pathname) } catch { return null }
  if (url.origin !== origin) return null
  const here = window.location
  if (url.hash && url.pathname === here.pathname && url.search === here.search) return null
  return url.pathname + url.search + url.hash
}

/**
 * Hold in-app link clicks while saves are pending (see file comment).
 * Listens on the document in the capture phase, so it runs before Next.js
 * <Link> handlers and can stop them until saving finishes.
 */
export function useLeaveGuard(opts: {
  hasPending: () => boolean
  flush: () => Promise<boolean>
  navigate: (href: string) => void
  onBlocked: (r: LeaveResult) => void
}) {
  const latest = useRef(opts)
  latest.current = opts

  useEffect(() => {
    let busy = false
    function onClick(e: MouseEvent) {
      const href = guardedHref(e, window.location.origin)
      if (!href || !latest.current.hasPending()) return
      e.preventDefault()
      e.stopPropagation()
      if (busy) return
      busy = true
      void saveThenNavigate({
        flush: () => latest.current.flush(),
        navigate: () => latest.current.navigate(href),
      }).then(
        r => { busy = false; if (!r.ok) latest.current.onBlocked(r) },
        () => { busy = false; latest.current.onBlocked({ ok: false, reason: 'lineup_not_saved' }) },
      )
    }
    document.addEventListener('click', onClick, true)
    return () => document.removeEventListener('click', onClick, true)
  }, [])
}
