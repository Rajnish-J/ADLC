// The signed-in person, or null. It never redirects and never fails: the page inside decides what happens then.
import 'server-only'
import { API_BASE_PATH, MyProfileSchema, type MyProfile } from '@adlc/contracts'
import { headers } from 'next/headers.js'
import { mintBearer } from './apiClient.ts'
import { readWebAuth, requestSession } from './webAuth.ts'

const TIMEOUT_MS = 10_000

export async function findMe(): Promise<MyProfile | null> {
  // Outside the try: Next.js learns from this call that the page cannot be built ahead of time.
  const cookie = (await headers()).get('cookie')
  try {
    const auth = readWebAuth()
    const session = auth && (await requestSession(auth, cookie))
    if (!auth || !session) return null
    const response = await fetch(new URL(`${API_BASE_PATH}/me`, auth.apiUrl), {
      headers: { authorization: `Bearer ${await mintBearer(auth, session)}` },
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    return response.ok ? MyProfileSchema.parse(await response.json()) : null
  } catch (error) {
    console.error('Reading the signed-in user failed:', error instanceof Error ? error.message : 'unknown error')
    return null
  }
}
