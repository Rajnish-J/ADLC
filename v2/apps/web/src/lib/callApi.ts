// Calls from the browser to the API, through the BFF proxy.
import { API_BASE_PATH } from '@adlc/contracts'
import type { ZodType } from 'zod'

const FAILED = 'That did not work. Check your connection and try again.'

/** `problem` is a sentence to show. `refused` when the API said no, and not when it could not be reached. */
export type ApiResult<T> = { data: T; problem?: never } | { data?: never; problem: string; refused: boolean }

interface CallOptions<T> {
  body?: unknown
  /** What the answer must look like. Without it the answer is ignored. */
  schema?: ZodType<T>
}

export async function callApi<T = undefined>(
  method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: `/${string}`,
  { body, schema }: CallOptions<T> = {},
): Promise<ApiResult<T>> {
  try {
    const response = await fetch(API_BASE_PATH + path, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
    if (response.ok) return { data: schema ? schema.parse(await response.json()) : (undefined as T) }
    const answer = (await response.json().catch(() => null)) as { message?: string } | null
    return { problem: answer?.message ?? FAILED, refused: response.status < 500 }
  } catch {
    return { problem: FAILED, refused: false }
  }
}
