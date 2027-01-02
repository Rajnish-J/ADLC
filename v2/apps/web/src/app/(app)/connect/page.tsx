// The page that VS Code opens to sign in (#237). The person sees which computer asks, and says yes or no. When they chose
// GitHub in VS Code, they sign in with it or link it first (#243).
import { ComputerRequestSchema, IdentityListSchema, signInPageFor } from '@adlc/contracts'
import { loadWebConfig } from '@adlc/core/env'
import type { Metadata } from 'next'
import { Page } from '../../../components/Page.tsx'
import { findMe } from '../../../server/auth/findMe.ts'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { getMe } from '../../../server/auth/getMe.ts'
import { linkOutcome } from '../account/account.ts'
import { LinkNotice } from '../account/LinkNotice.tsx'
import { AllowComputer } from './AllowComputer.tsx'
import { ChooseAccount, LinkGitHub } from './GitHubFirst.tsx'

export const metadata: Metadata = { title: 'Sign in to VS Code' }

interface ConnectPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function ConnectPage({ searchParams }: ConnectPageProps) {
  const query = await searchParams
  const request = ComputerRequestSchema.safeParse(query).data
  // The same page again after a sign-in, with what VS Code asked for.
  const here = request ? signInPageFor('', request) : '/connect'
  const { authMode, github, google } = loadWebConfig(process.env)
  const wantsGitHub = request?.method === 'github' && github !== null
  // In dev mode nobody signs in with GitHub, so that goes to the login page.
  if (wantsGitHub && authMode !== 'dev' && !(await findMe())) {
    return <ChooseAccount computer={request.name} here={here} hasGoogle={google !== null} />
  }
  const { user } = await getMe(here)
  const person = { name: user.displayName, email: user.email }
  const outcome = wantsGitHub ? linkOutcome('GitHub', query.github) : null
  const hasGitHub =
    wantsGitHub &&
    IdentityListSchema.parse(await getFromApi('/me/identities', here)).identities.some(
      ({ provider }) => provider === 'github',
    )
  return (
    <Page crumbs={{ section: 'Settings', page: 'Sign in to VS Code' }} title="Sign in to VS Code">
      {outcome && <LinkNotice outcome={outcome} />}
      {request && wantsGitHub && !hasGitHub ? (
        <LinkGitHub here={here} person={person} />
      ) : request ? (
        <AllowComputer request={request} here={here} person={person} />
      ) : (
        <p role="alert" className="max-w-2xl text-sm">
          This link is not complete. Run <strong>ADLC: Sign In</strong> in VS Code again.
        </p>
      )}
    </Page>
  )
}
