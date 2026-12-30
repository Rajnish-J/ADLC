import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { toast } from 'sonner'
import type { ZodType } from 'zod'
import { callApi } from '../lib/callApi.ts'

interface Action<T> {
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  path: `/${string}`
  body?: unknown
  schema?: ZodType<T>
  /** Shows the change until the page has loaded again. */
  optimistic?: () => void
  /** What the toast says. */
  success?: string | ((data: T) => string)
  onSuccess?: (data: T) => void
  /** Instead of a toast. */
  onProblem?: (problem: string) => void
}

/**
 * Changes something at the API, then loads the page again. `busy` lasts until the new data is there, so the next change
 * is based on it. When the API refuses it the page loads too, because the usual reason is that someone else was faster.
 */
export function useApiAction() {
  const router = useRouter()
  const [busy, startTransition] = useTransition()

  function run<T = undefined>({ method, path, body, schema, optimistic, success, onSuccess, onProblem }: Action<T>) {
    startTransition(async () => {
      optimistic?.()
      const result = await callApi<T>(method, path, { body, ...(schema && { schema }) })
      // State set after an await needs its own transition to belong to this one.
      startTransition(() => {
        if (result.problem !== undefined) {
          if (onProblem) onProblem(result.problem)
          else toast.error(result.problem)
          if (result.refused) router.refresh()
          return
        }
        if (success) toast.success(typeof success === 'string' ? success : success(result.data))
        onSuccess?.(result.data)
        router.refresh()
      })
    })
  }
  return { busy, run }
}
