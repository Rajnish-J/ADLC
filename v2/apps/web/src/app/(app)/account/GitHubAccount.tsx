'use client'
// Lets the platform commit and create branches as the person, through the GitHub App or with a token of theirs, or takes
// that back.
import { GITHUB_TOKEN_PAGE, GITHUB_TOKEN_RIGHTS, type GitHubAuthorization } from '@adlc/contracts'
import { useId, useState, type FormEvent } from 'react'
import { ConfirmDialog } from '../../../components/ConfirmDialog.tsx'
import { Field, FormDialog, FormEnd } from '../../../components/FormDialog.tsx'
import { Badge } from '../../../components/ui/badge.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Input } from '../../../components/ui/input.tsx'
import { useApiAction } from '../../../hooks/use-api-action.ts'
import { describeGitHub, toGitHubTokenInput } from './account.ts'

const START = '/api/auth/github/connect/start?returnTo=%2Faccount'

interface GitHubAccountProps {
  authorization: GitHubAuthorization | null
  /** Whether the server has a GitHub App. A token works without one. */
  canConnect: boolean
  /** From the server, so that both render the same. */
  now: number
}

export function GitHubAccount({ authorization, canConnect, now }: GitHubAccountProps) {
  const { busy, run } = useApiAction()
  if (!authorization) {
    return (
      <div className="flex flex-wrap gap-2">
        {canConnect && (
          // Not a Link: the address leads to GitHub, and must not be opened ahead of a click.
          <Button nativeButton={false} render={<a href={START} />}>
            Connect with GitHub
          </Button>
        )}
        <TokenDialog label="Use a personal access token" />
      </div>
    )
  }
  const { account, detail, ended } = describeGitHub(authorization, now)
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="space-y-1">
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium break-all">
          {account}
          {ended ? (
            <Badge variant="destructive">ended</Badge>
          ) : (
            <Badge className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">connected</Badge>
          )}
        </p>
        <p className="text-xs text-muted-foreground tabular-nums">{detail}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {authorization.kind === 'pat' && <TokenDialog label="Replace token" />}
        <ConfirmDialog
          trigger={
            <Button variant="outline" disabled={busy}>
              Disconnect
            </Button>
          }
          title="Disconnect GitHub?"
          description={
            authorization.kind === 'pat'
              ? 'The stored token is deleted, and you can no longer commit or create branches here or in VS Code until you connect again. To end the token itself, delete it in your GitHub settings.'
              : 'You can no longer commit or create branches here until you connect again. Signing in with GitHub connects it too. To take the access back on GitHub too, revoke the app in your GitHub settings.'
          }
          confirm="Disconnect"
          onConfirm={() => run({ method: 'DELETE', path: '/me/github-authorization', success: 'GitHub disconnected' })}
        />
      </div>
    </div>
  )
}

function TokenDialog({ label }: { label: string }) {
  return (
    <FormDialog
      trigger={<Button variant="outline">{label}</Button>}
      title="Use a GitHub token"
      description="A fine-grained personal access token of yours. It is checked with GitHub, stored encrypted and never shown again. It is for your repositories only and does not sign you in."
    >
      {(close) => <TokenForm onDone={close} />}
    </FormDialog>
  )
}

/** The token lives only in this form, which is gone when the dialog closes. */
function TokenForm({ onDone }: { onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [token, setToken] = useState('')
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { input, errors } = toGitHubTokenInput({ token })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!input) return
    run({
      method: 'PUT',
      path: '/me/github-authorization/token',
      body: input,
      success: 'GitHub connected',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <p className="text-sm text-muted-foreground">
        <a
          href={GITHUB_TOKEN_PAGE}
          target="_blank"
          rel="noreferrer"
          className="font-medium text-foreground underline underline-offset-4"
        >
          Make one on GitHub
        </a>{' '}
        for the repositories you work on, with these permissions: {GITHUB_TOKEN_RIGHTS}.
      </p>
      <Field id={id} label="Token" error={tried ? errors?.token : undefined} required>
        {(control) => (
          // Not a password of this site, so no password manager should offer or keep one.
          <Input
            {...control}
            value={token}
            onChange={({ target }) => setToken(target.value)}
            type="password"
            autoComplete="new-password"
            placeholder="github_pat_…"
          />
        )}
      </Field>
      <FormEnd notice={notice} busy={busy} submit="Save token" />
    </form>
  )
}
