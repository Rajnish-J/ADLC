// Calls from the browser to the API, through the BFF proxy.
import { API_BASE_PATH } from '@adlc/contracts'
import type { ZodType } from 'zod'

export const FAILED = 'That did not work. Check your connection and try again.'

/** `problem` is a sentence to show. `refused` when the API said no, and not when it could not be reached. */
export type ApiResult<T> = { data: T; problem?: never } | { data?: never; problem: string; refused: boolean }

interface CallOptions<T> {
  body?: unknown
  /** What the answer must look like. Without it the answer is ignored. */
  schema?: ZodType<T>
}

/** Also says which refusal it is: `code` is the name of the error, and `details` is what comes with it. */
export type ApiAnswer<T> =
  | { data: T; problem?: never }
  | { data?: never; problem: string; refused: boolean; code: string | null; details: unknown }

type Method = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export async function requestApi<T = undefined>(
  method: Method,
  path: `/${string}`,
  { body, schema }: CallOptions<T> = {},
): Promise<ApiAnswer<T>> {
  try {
    const response = await fetch(API_BASE_PATH + path, {
      method,
      ...(body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
    })
    if (response.ok) return { data: schema ? schema.parse(await response.json()) : (undefined as T) }
    return { ...(await refusalOf(response)), refused: response.status < 500 }
  } catch {
    return { problem: FAILED, refused: false, code: null, details: null }
  }
}

/** What an answer that is not a success says. */
export async function refusalOf(response: Response) {
  const answer = (await response.json().catch(() => null)) as {
    error?: string
    message?: string
    details?: unknown
  } | null
  return { problem: answer?.message ?? FAILED, code: answer?.error ?? null, details: answer?.details ?? null }
}

export async function callApi<T = undefined>(
  method: Method,
  path: `/${string}`,
  options: CallOptions<T> = {},
): Promise<ApiResult<T>> {
  const answer = await requestApi(method, path, options)
  return answer.problem === undefined ? answer : { problem: answer.problem, refused: answer.refused }
}
