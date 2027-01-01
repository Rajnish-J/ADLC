// The BFF proxy: /api/v1/<path> in the browser is the same path at the API, with a bearer in place of the cookie.
import 'server-only'
import { API_BASE_PATH } from '@adlc/contracts'
import { mintBearer } from './apiClient.ts'
import { readWebAuth, requestSession } from './webAuth.ts'

const PREFIX = `${API_BASE_PATH}/`
/** Stays open for as long as the browser listens. */
const EVENTS_PATH = `${PREFIX}events`
/** An assistant's answer, which can take minutes. */
const CHAT_STREAM_PATH = /^\/chat\/sessions\/[^/]+\/(turns|approvals)$/
/** The zip of a repository, which can be large. */
const ARCHIVE_PATH = /^\/projects\/[^/]+\/repository\/archive$/
const TIMEOUT_MS = 30_000
/** Only these headers cross, so the browser's Cookie and Authorization never reach the API. */
const REQUEST_HEADERS = ['accept', 'content-type']
const RESPONSE_HEADERS = ['content-type', 'content-disposition', 'retry-after']

const answer = (status: number, error: string, message: string) =>
  Response.json({ error, message }, { status, headers: { 'cache-control': 'no-store' } })

/** The API path for a request path, or null for anything that could reach another place than it says. */
function apiPath(pathname: string): string | null {
  if (!pathname.startsWith(PREFIX)) return null
  const segments = pathname.slice(PREFIX.length).split('/')
  try {
    const decoded = segments.map((segment) => decodeURIComponent(segment))
    if (decoded.some((part) => part === '' || part === '.' || part === '..' || /[/\\%]/.test(part))) return null
    // The internal routes are for the web app's own code, never for a browser.
    if (decoded[0]!.toLowerCase() === 'internal') return null
  } catch {
    return null
  }
  return pathname
}

/** Whether the answer is a stream that may take longer than any other answer. */
function isStreamed(method: string, path: string): boolean {
  const route = path.slice(API_BASE_PATH.length)
  if (method === 'POST') return CHAT_STREAM_PATH.test(route)
  return method === 'GET' && (path === EVENTS_PATH || ARCHIVE_PATH.test(route))
}

const pick = (from: Headers, names: readonly string[]) => {
  const result = new Headers()
  for (const name of names) {
    const value = from.get(name)
    if (value !== null) result.set(name, value)
  }
  return result
}

export async function forwardToApi(request: Request): Promise<Response> {
  const { pathname, search } = new URL(request.url)
  const path = apiPath(pathname)
  if (!path) return answer(404, 'not_found', 'There is nothing here.')
  const auth = readWebAuth()
  const session = auth && (await requestSession(auth, request.headers.get('cookie')))
  if (!auth || !session) return answer(401, 'unauthorized', 'Sign in again.')

  const headers = pick(request.headers, REQUEST_HEADERS)
  headers.set('authorization', `Bearer ${await mintBearer(auth, session)}`)
  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  const isStream = isStreamed(request.method, path)
  const timeout = new AbortController()
  const timer = setTimeout(() => timeout.abort(), TIMEOUT_MS)
  let response: Response
  try {
    response = await fetch(new URL(path + search, auth.apiUrl), {
      method: request.method,
      headers,
      body: hasBody ? request.body : null,
      // Needed to send a body as it arrives.
      duplex: 'half',
      redirect: 'error',
      // A browser that leaves ends its stream at the API too.
      signal: isStream ? AbortSignal.any([timeout.signal, request.signal]) : AbortSignal.timeout(TIMEOUT_MS),
    } as RequestInit)
  } catch {
    return answer(502, 'api_unavailable', 'The service is not available right now. Try again later.')
  } finally {
    // For a stream, the limit covers only the time until it opens.
    clearTimeout(timer)
  }
  const result = pick(response.headers, RESPONSE_HEADERS)
  result.set('cache-control', isStream ? 'no-store, no-transform' : 'no-store')
  // Compressing or buffering would hold events back.
  if (isStream) result.set('x-accel-buffering', 'no')
  return new Response(response.body, { status: response.status, headers: result })
}
