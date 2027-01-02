import { useRouter } from 'next/navigation.js'
import { useEffect, useRef } from 'react'
import { listen, type LiveScope } from '../lib/liveEvents.ts'

/** So that a new kind of change cannot be forgotten here. */
type Every = Record<keyof LiveScope, unknown>

/** Loads the data of the page again when something in the scope changes. While paused, that waits. */
export function useLiveRefresh(scope: LiveScope, paused = false): void {
  const { projectKey, storyNumber, runs, memory, debug, benchmark, repo, environment, account } = scope
  const router = useRouter()
  const state = useRef({ paused, due: false })

  useEffect(() => {
    state.current.paused = paused
    if (paused || !state.current.due) return
    state.current.due = false
    router.refresh()
  }, [paused, router])

  useEffect(
    () =>
      // Each field, so that a new object with the same scope does not connect again.
      listen(
        { projectKey, storyNumber, runs, memory, debug, benchmark, repo, environment, account } satisfies Every,
        () => {
          if (state.current.paused) state.current.due = true
          else router.refresh()
        },
      ),
    [projectKey, storyNumber, runs, memory, debug, benchmark, repo, environment, account, router],
  )
}
