// The signed-in person's profile. The flow that connects GitHub comes back here.
import { GitHubAuthorizationSchema, IdentityListSchema } from '@adlc/contracts'
import { loadWebConfig } from '@adlc/core/env'
import type { Metadata } from 'next'
import { Page } from '../../../components/Page.tsx'
import { SettingsTabs } from '../../../components/SettingsTabs.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card.tsx'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { getMe } from '../../../server/auth/getMe.ts'
import { linkOutcome } from './account.ts'
import { GitHubAccount } from './GitHubAccount.tsx'
import { ProfileForm } from './ProfileForm.tsx'
import { SignInAccounts } from './SignInAccounts.tsx'

export const metadata: Metadata = { title: 'Account' }

interface AccountPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function AccountPage({ searchParams }: AccountPageProps) {
  const { user, organization } = await getMe('/account')
  const [authorization, { identities }] = await Promise.all([
    getFromApi('/me/github-authorization', '/account').then((data) => GitHubAuthorizationSchema.nullable().parse(data)),
    getFromApi('/me/identities', '/account').then((data) => IdentityListSchema.parse(data)),
  ])
  const query = await searchParams
  const outcome = linkOutcome('GitHub', query.github) ?? linkOutcome('Google', query.google)
  const { google, github } = loadWebConfig(process.env)
  const available = { google: google !== null, github: github !== null }
  return (
    <Page
      crumbs={{ section: 'Settings', page: 'Account' }}
      title={user.displayName}
      description="Your account."
      tabs={<SettingsTabs current="/account" />}
    >
      {outcome && (
        <p
          role={outcome.ok ? 'status' : 'alert'}
          className={`max-w-2xl rounded-lg px-4 py-3 text-sm ${outcome.ok ? 'bg-emerald-500/15' : 'bg-destructive/10 text-destructive'}`}
        >
          {outcome.message}
        </p>
      )}
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="break-all">{user.email}</CardTitle>
          <CardDescription>{organization.name}</CardDescription>
        </CardHeader>
        <CardContent>
          <ProfileForm displayName={user.displayName} />
        </CardContent>
      </Card>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Sign-in accounts</CardTitle>
          <CardDescription>Each of them signs you in to this account, here and in VS Code.</CardDescription>
        </CardHeader>
        <CardContent>
          <SignInAccounts identities={identities} available={available} />
        </CardContent>
      </Card>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>GitHub</CardTitle>
          <CardDescription>
            Commits, branches and pull requests you make here or in VS Code are made on GitHub as you.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <GitHubAccount authorization={authorization} canConnect={available.github} now={Date.now()} />
        </CardContent>
      </Card>
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Sign out</CardTitle>
          <CardDescription>Ends your session in this browser.</CardDescription>
        </CardHeader>
        <CardContent>
          <form method="post" action="/api/auth/sign-out">
            <Button type="submit" variant="outline">
              Sign out
            </Button>
          </form>
        </CardContent>
      </Card>
    </Page>
  )
}
