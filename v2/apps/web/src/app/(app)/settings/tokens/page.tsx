// The computers where VS Code is signed in, personal access tokens, and signing out everywhere.
import { AccessTokensSchema } from '@adlc/contracts'
import type { Metadata } from 'next'
import { Page } from '../../../../components/Page.tsx'
import { SettingsTabs } from '../../../../components/SettingsTabs.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card.tsx'
import { Checkbox } from '../../../../components/ui/checkbox.tsx'
import { getFromApi } from '../../../../server/auth/getFromApi.ts'
import { TokenManager } from './TokenManager.tsx'

export const metadata: Metadata = { title: 'Access tokens' }

/** A token made this recently is pointed out, so that its owner notices one they did not make. */
const NEW_FOR_MS = 7 * 24 * 60 * 60 * 1000

export default async function TokensPage() {
  const { tokens } = AccessTokensSchema.parse(await getFromApi('/tokens', '/settings/tokens'))
  const now = Date.now()
  const since = now - NEW_FOR_MS
  const recent = tokens.filter((token) => Date.parse(token.createdAt) > since)
  return (
    <Page
      crumbs={{ section: 'Settings', page: 'Access tokens' }}
      title="Access tokens"
      description="Where VS Code is signed in as you, and the tokens that scripts use to call the API as you."
      tabs={<SettingsTabs current="/settings/tokens" />}
    >
      {recent.length > 0 && (
        <p role="status" className="max-w-2xl rounded-lg bg-amber-500/15 px-4 py-3 text-sm">
          New in the last 7 days: {recent.map((token) => token.name).join(', ')}. If one of these is not yours, remove
          or revoke it and sign out everywhere.
        </p>
      )}
      <TokenManager tokens={tokens} now={now} />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle>Sign out everywhere</CardTitle>
          <CardDescription>Ends every session of your account, this one too.</CardDescription>
        </CardHeader>
        <CardContent>
          <form method="post" action="/api/auth/sign-out-everywhere" className="flex flex-col items-start gap-4">
            <label className="flex items-center gap-2 text-sm">
              <Checkbox name="revokeTokens" defaultChecked /> Revoke my access tokens too, and sign VS Code out on all
              my computers
            </label>
            <Button type="submit" variant="destructive">
              Sign out everywhere
            </Button>
          </form>
        </CardContent>
      </Card>
    </Page>
  )
}
