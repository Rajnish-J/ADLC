// For pages: reads from the API as the signed-in person, and sends anyone without a live session to /login.
// What the API does not find becomes the 404 page.
// /login never calls this, so the redirect cannot loop.
import 'server-only'
import { API_BASE_PATH } from '@adlc/contracts'
import { headers } from 'next/headers.js'
import { notFound, redirect } from 'next/navigation.js'
import { mintBearer } from './apiClient.ts'
import { safeReturnPath } from './returnPath.ts'
import { readWebAuth, requestSession } from './webAuth.ts'

const TIMEOUT_MS = 10_000

/** GET `path`, such as /me, at the API. `returnTo` is the page to come back to after signing in. */
export async function getFromApi(path: `/${string}`, returnTo = '/'): Promise<unknown> {
  const login = `/login?${new URLSearchParams({ returnTo: safeReturnPath(returnTo) })}`
  // Read first, whatever the settings are. Without it Next.js would build the page ahead of time, when nothing is
  // configured, and every visitor would get that redirect.
  const cookie = (await headers()).get('cookie')
  const auth = readWebAuth()
  const session = auth && (await requestSession(auth, cookie))
  if (!auth || !session) redirect(login)
  const response = await fetch(new URL(API_BASE_PATH + path, auth.apiUrl), {
    headers: { authorization: `Bearer ${await mintBearer(auth, session)}` },
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (response.status === 401) redirect(login)
  if (response.status === 404) notFound()
  if (!response.ok) throw new Error(`The API answered ${response.status}`)
  return response.json()
}
