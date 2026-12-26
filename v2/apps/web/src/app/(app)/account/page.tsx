// The signed-in person's profile. The flow that connects GitHub comes back here.
import { GitHubAuthorizationSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import { Page } from '../../../components/Page.tsx'
import { SettingsTabs } from '../../../components/SettingsTabs.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card.tsx'
import { getFromApi } from '../../../server/auth/getFromApi.ts'
import { getMe } from '../../../server/auth/getMe.ts'
import { connectOutcome } from './account.ts'
import { GitHubAccount } from './GitHubAccount.tsx'
import { ProfileForm } from './ProfileForm.tsx'

export const metadata: Metadata = { title: 'Account' }

interface AccountPageProps {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}

export default async function AccountPage({ searchParams }: AccountPageProps) {
  const { user, organization } = await getMe('/account')
  const authorization = GitHubAuthorizationSchema.nullable().parse(
    await getFromApi('/me/github-authorization', '/account'),
  )
  const outcome = connectOutcome((await searchParams).github)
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
          <CardTitle>GitHub</CardTitle>
          <CardDescription>Commits and branches you make here are made on GitHub as you.</CardDescription>
        </CardHeader>
        <CardContent>
          <GitHubAccount authorization={authorization} />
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
