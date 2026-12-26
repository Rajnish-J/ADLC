import { useEffect } from 'react'

/** The page a click leads to, when it leads away within the app. Null for anything else. */
export function pageOf(event: Pick<MouseEvent, 'target' | 'button' | 'metaKey' | 'ctrlKey' | 'shiftKey' | 'altKey'>) {
  if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return null
  const link = event.target instanceof Element ? event.target.closest('a') : null
  if (!link || link.target === '_blank' || link.hasAttribute('download')) return null
  if (link.origin !== window.location.origin || link.pathname === window.location.pathname) return null
  return link.pathname + link.search + link.hash
}

/**
 * Keeps unsaved work from getting lost: `onLeave` gets the page that a link leads to, and the browser asks before it
 * closes or reloads the tab. The Back button of the browser cannot be stopped.
 */
export function useLeaveGuard(dirty: boolean, onLeave: (page: string) => void): void {
  useEffect(() => {
    if (!dirty) return
    const ask = (event: BeforeUnloadEvent) => event.preventDefault()
    const click = (event: MouseEvent) => {
      const page = pageOf(event)
      if (page === null) return
      event.preventDefault()
      event.stopPropagation()
      onLeave(page)
    }
    window.addEventListener('beforeunload', ask)
    // Before the router sees it.
    window.addEventListener('click', click, true)
    return () => {
      window.removeEventListener('beforeunload', ask)
      window.removeEventListener('click', click, true)
    }
  }, [dirty, onLeave])
}
