'use client'
// Lets the platform commit and create branches as the person, or takes that back.
import type { GitHubAuthorization } from '@adlc/contracts'
import { ConfirmDialog } from '../../../components/ConfirmDialog.tsx'
import { Badge } from '../../../components/ui/badge.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { useApiAction } from '../../../hooks/use-api-action.ts'
import { day } from '../../../lib/format.ts'

const START = '/api/auth/github/connect/start?returnTo=%2Faccount'

export function GitHubAccount({ authorization }: { authorization: GitHubAuthorization | null }) {
  const { busy, run } = useApiAction()
  if (!authorization) {
    return (
      // Not a Link: the address leads to GitHub, and must not be opened ahead of a click.
      <Button nativeButton={false} render={<a href={START} />}>
        Connect GitHub
      </Button>
    )
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-1">
        <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">connected</Badge>
        <p className="text-xs text-muted-foreground tabular-nums">
          Since {day(authorization.createdAt)}. Connect again by {day(authorization.refreshExpiresAt)}.
        </p>
      </div>
      <ConfirmDialog
        trigger={
          <Button variant="outline" disabled={busy}>
            Disconnect
          </Button>
        }
        title="Disconnect GitHub?"
        description="You can no longer commit or create branches here until you connect again. Signing in with GitHub connects it too. To take the access back on GitHub too, revoke the app in your GitHub settings."
        confirm="Disconnect"
        onConfirm={() => run({ method: 'DELETE', path: '/me/github-authorization', success: 'GitHub disconnected' })}
      />
    </div>
  )
}
