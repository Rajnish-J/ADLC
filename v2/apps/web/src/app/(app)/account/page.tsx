// Who is signed in.
import type { Metadata } from 'next'
import { Page } from '../../../components/Page.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card.tsx'
import { getMe } from '../../../server/auth/getMe.ts'

export const metadata: Metadata = { title: 'Account' }

export default async function AccountPage() {
  const { user, organization } = await getMe('/account')
  return (
    <Page crumbs={{ section: 'Settings', page: 'Account' }} title={user.displayName} description="Your account.">
      <Card className="max-w-xl">
        <CardHeader>
          <CardTitle>{user.email}</CardTitle>
          <CardDescription>{organization.name}</CardDescription>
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
