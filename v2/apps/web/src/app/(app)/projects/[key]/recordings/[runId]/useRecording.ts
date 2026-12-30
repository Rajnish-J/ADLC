import { RecordingPageSchema, type RunEvent } from '@adlc/contracts'
import { useCallback, useEffect, useRef, useState } from 'react'
import { callApi } from '../../../../../../lib/callApi.ts'
import { queryOf } from '../../../../../../lib/forms.ts'

/**
 * Loads the events of a run page by page, so that the first ones are there at once. `count` is how many there are now.
 * When it changes, the new ones are added.
 */
export function useRecording(projectKey: string, runId: string, count: number) {
  const [events, setEvents] = useState<RunEvent[]>([])
  const [isComplete, setComplete] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  /** The number of the last event that is here. */
  const last = useRef<number | null>(null)

  useEffect(() => {
    let isHere = true
    const load = async () => {
      for (;;) {
        const { data, problem } = await callApi(
          'GET',
          `/projects/${projectKey}/runs/${runId}/recording${queryOf({ after: last.current })}`,
          { schema: RecordingPageSchema },
        )
        // Another load took over. It goes on after what was added until now.
        if (!isHere) return
        setProblem(problem ?? null)
        if (!data) return
        const { events: added, nextAfter } = data
        if (added.length > 0) {
          last.current = added.at(-1)!.seq
          setEvents((all) => [...all, ...added])
        }
        if (nextAfter === null) return setComplete(true)
      }
    }
    void load()
    return () => {
      isHere = false
    }
  }, [projectKey, runId, count, attempt])

  return { events, isComplete, problem, retry: useCallback(() => setAttempt((n) => n + 1), []) }
}
