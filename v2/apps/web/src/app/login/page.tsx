import { OAUTH_PROVIDERS, SIGN_IN_ERROR_DETAILS, SignInErrorCodeSchema, type OAuthProvider } from '@adlc/contracts'
import { PLATFORM_NAME } from '@adlc/core'
import { loadWebConfig } from '@adlc/core/env'
import type { Metadata } from 'next'
import { headers } from 'next/headers'
import { SignInFrame, SignInLink } from '../../components/SignInFrame.tsx'
import { Button } from '../../components/ui/button.tsx'
import { safeReturnPath } from '../../server/auth/returnPath.ts'
import { readWebAuth, requestSession } from '../../server/auth/webAuth.ts'
import { DevUserPicker } from './DevUserPicker.tsx'

export const metadata: Metadata = { title: 'Sign in' }

const NAMES: Record<OAuthProvider, string> = { google: 'Google', github: 'GitHub' }

interface Query {
  returnTo?: string | string[]
  error?: string | string[]
  /** `link` when somebody has to sign in again before an account can be linked. */
  reason?: string | string[]
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<Query> }) {
  const { returnTo, error, reason } = await searchParams
  const path = safeReturnPath(typeof returnTo === 'string' ? returnTo : null)
  const query = new URLSearchParams({ returnTo: path })
  // Only a known code is shown, never text from the address.
  const code = SignInErrorCodeSchema.safeParse(error).data
  const cookie = (await headers()).get('cookie')
  const auth = readWebAuth()
  // Only whether this browser holds a session. It never calls the API, so a dead session cannot cause a loop.
  const session = auth && (await requestSession(auth, cookie))
  return (
    <SignInFrame title="Sign in" description={`to ${PLATFORM_NAME}`}>
      {code && (
        <p role="alert" className="rounded-2xl bg-rose-500/15 px-4 py-3 text-sm text-rose-300">
          {SIGN_IN_ERROR_DETAILS[code].message}
        </p>
      )}
      {!code && reason === 'link' && (
        <p role="status" className="rounded-2xl bg-white/5 px-4 py-3 text-sm text-muted-foreground">
          To link another account, first sign in again the way you did before.
        </p>
      )}
      {loadWebConfig(process.env).authMode === 'dev' ? (
        <DevUserPicker auth={auth} returnTo={path} />
      ) : (
        <ul className="flex flex-col gap-3">
          {OAUTH_PROVIDERS.map((provider) => (
            <li key={provider}>
              <SignInLink href={`/api/auth/${provider}/start?${query}`}>Continue with {NAMES[provider]}</SignInLink>
            </li>
          ))}
        </ul>
      )}
      {session && (
        <form method="post" action="/api/auth/sign-out" className="text-center">
          <Button type="submit" variant="ghost">
            Sign out
          </Button>
        </form>
      )}
    </SignInFrame>
  )
}
