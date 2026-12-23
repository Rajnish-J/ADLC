// A plain sign-in page, so that there is somewhere to send people without a session. #33 designs the real one.
import { OAUTH_PROVIDERS, type OAuthProvider } from '@adlc/contracts'
import { loadWebConfig } from '@adlc/core/env'
import { headers } from 'next/headers'
import { safeReturnPath } from '../../server/auth/returnPath.ts'
import { readWebAuth, requestSession } from '../../server/auth/webAuth.ts'
import { DevUserPicker } from './DevUserPicker.tsx'

const NAMES: Record<OAuthProvider, string> = { google: 'Google', github: 'GitHub' }

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ returnTo?: string | string[] }> }) {
  const { returnTo } = await searchParams
  const path = safeReturnPath(typeof returnTo === 'string' ? returnTo : null)
  const query = new URLSearchParams({ returnTo: path })
  const cookie = (await headers()).get('cookie')
  const auth = readWebAuth()
  // Only whether this browser holds a session. It never calls the API, so a dead session cannot cause a loop.
  const session = auth && (await requestSession(auth, cookie))
  return (
    <main>
      <h1>Sign in</h1>
      {loadWebConfig(process.env).authMode === 'dev' ? (
        <DevUserPicker auth={auth} returnTo={path} />
      ) : (
        <ul>
          {OAUTH_PROVIDERS.map((provider) => (
            <li key={provider}>
              <a href={`/api/auth/${provider}/start?${query}`}>Continue with {NAMES[provider]}</a>
            </li>
          ))}
        </ul>
      )}
      {session && (
        <form method="post" action="/api/auth/sign-out">
          <button type="submit">Sign out</button>
        </form>
      )}
    </main>
  )
}
