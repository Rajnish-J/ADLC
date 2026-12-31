import { useCallback, useEffect, useState } from 'react'
import type { ZodType } from 'zod'
import { requestApi, type ApiAnswer } from '../lib/callApi.ts'

/**
 * Reads from the API in the browser. Nothing is read while `path` is null. A new `version` reads the same path again,
 * and the old data stays until the new is there. Give it a schema that does not change between renders.
 */
export function useApiData<T>(path: `/${string}` | null, schema: ZodType<T>, version = '') {
  const [loaded, setLoaded] = useState<{ path: string; answer: ApiAnswer<T> } | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (path === null) return
    let current = true
    void requestApi('GET', path, { schema }).then((answer) => {
      if (current) setLoaded({ path, answer })
    })
    return () => {
      current = false
    }
  }, [path, schema, version, attempt])

  const answer = loaded?.path === path ? loaded.answer : null
  return { data: answer?.data, problem: answer?.problem, retry: useCallback(() => setAttempt((n) => n + 1), []) }
}
