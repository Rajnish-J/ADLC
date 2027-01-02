'use client'
// The Google and GitHub accounts a person signs in with. The last one stays.
import { OAUTH_PROVIDERS, type Identity, type OAuthProvider } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { toast } from 'sonner'
import { ConfirmDialog } from '../../../components/ConfirmDialog.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { FAILED, refusalOf } from '../../../lib/callApi.ts'
import { day } from '../../../lib/format.ts'

const NAMES: Record<OAuthProvider, string> = { google: 'Google', github: 'GitHub' }

interface SignInAccountsProps {
  identities: readonly Identity[]
  /** Which ones the server is set up for. */
  available: Record<OAuthProvider, boolean>
}

export function SignInAccounts({ identities, available }: SignInAccountsProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()

  function remove(provider: OAuthProvider) {
    startTransition(async () => {
      try {
        // Not the API itself: the web app also renews the cookie of this browser.
        const response = await fetch('/api/auth/unlink', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ provider }),
        })
        if (response.ok) toast.success(`${NAMES[provider]} removed`)
        else toast.error((await refusalOf(response)).problem)
      } catch {
        toast.error(FAILED)
      }
      startTransition(() => router.refresh())
    })
  }

  return (
    <ul className="divide-y">
      {OAUTH_PROVIDERS.map((provider) => {
        const name = NAMES[provider]
        const identity = identities.find((one) => one.provider === provider)
        return (
          <li key={provider} className="flex flex-wrap items-center justify-between gap-3 py-3 first:pt-0 last:pb-0">
            <div>
              <p className="text-sm font-medium">{name}</p>
              <p className="text-xs break-all text-muted-foreground">
                {identity
                  ? `${identity.email}, since ${day(identity.linkedAt)}`
                  : available[provider]
                    ? 'Not linked'
                    : 'Not set up on the server'}
              </p>
            </div>
            {identity ? (
              identities.length > 1 && (
                <ConfirmDialog
                  trigger={
                    <Button variant="outline" disabled={busy} aria-label={`Remove ${name}`}>
                      Remove
                    </Button>
                  }
                  title={`Remove ${name}?`}
                  description={`You can no longer sign in with ${name}.${provider === 'github' ? ' GitHub is also disconnected from your commits here.' : ''}`}
                  confirm="Remove"
                  onConfirm={() => remove(provider)}
                />
              )
            ) : available[provider] ? (
              // Not a Link: the address leads to the provider, and must not be opened ahead of a click.
              <Button
                variant="outline"
                nativeButton={false}
                render={<a href={`/api/auth/${provider}/connect/start?returnTo=%2Faccount`} />}
              >
                Link {name}
              </Button>
            ) : null}
          </li>
        )
      })}
    </ul>
  )
}
