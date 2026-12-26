'use client'
import type { GitConnection } from '@adlc/contracts'
import { KeyRound, Plus } from 'lucide-react'
import { useId, useState, type FormEvent } from 'react'
import { ConfirmDialog } from '../../../../components/ConfirmDialog.tsx'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { Field, FormDialog, FormEnd } from '../../../../components/FormDialog.tsx'
import { RowList } from '../../../../components/RowList.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'
import { Button } from '../../../../components/ui/button.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { day } from '../../../../lib/format.ts'
import { stateOf, toConnectionInput, type ConnectionValues } from './connections.ts'

/** `now` comes from the server, so that both render the same. */
export function ConnectionRows({ connections, now }: { connections: GitConnection[]; now: number }) {
  const { busy, run } = useApiAction()
  if (connections.length === 0) {
    return (
      <EmptyState icon={KeyRound} title="No connections yet">
        Public repositories need none. Add a token to reach the private repositories of a GitHub user or organization.
      </EmptyState>
    )
  }
  return (
    <RowList>
      {connections.map((connection) => {
        const { id, name, owner, kind, credentialHint, expiresAt, lastUsedAt } = connection
        const state = stateOf(connection, now)
        return (
          <li key={id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium break-words">{name}</p>
              <p className="text-xs break-words text-muted-foreground tabular-nums">
                {owner}, {kind === 'pat' ? `token ending in ${credentialHint ?? '?'}` : 'GitHub App'},{' '}
                {expiresAt ? `${state === 'expired' ? 'expired' : 'expires'} ${day(expiresAt)}` : 'does not expire'},{' '}
                {lastUsedAt ? `last used ${day(lastUsedAt)}` : 'never used'}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Badge variant={state === 'active' ? 'secondary' : 'destructive'}>{state}</Badge>
              <ConfirmDialog
                trigger={
                  <Button variant="destructive" size="sm" disabled={busy} aria-label={`Remove ${name}`}>
                    Remove
                  </Button>
                }
                title={`Remove "${name}"?`}
                description={`The stored token is deleted. Repositories of ${owner} that need it stop syncing, unless another connection reaches them. This cannot be undone.`}
                confirm="Remove connection"
                onConfirm={() =>
                  run({ method: 'DELETE', path: `/git-connections/${id}`, success: 'Connection removed' })
                }
              />
            </div>
          </li>
        )
      })}
    </RowList>
  )
}

export function NewConnectionDialog() {
  return (
    <FormDialog
      trigger={
        <Button>
          <Plus aria-hidden /> Add token
        </Button>
      }
      title="Add a GitHub token"
      description="A fine-grained personal access token that can read the contents of the repositories. It is checked with GitHub, stored encrypted and never shown again."
    >
      {(close) => <ConnectionForm onDone={close} />}
    </FormDialog>
  )
}

/** The token lives only in this form, which is gone when the dialog closes. */
function ConnectionForm({ onDone }: { onDone: () => void }) {
  const id = useId()
  const { busy, run } = useApiAction()
  const [values, setValues] = useState<ConnectionValues>({ name: '', owner: '', token: '' })
  const [tried, setTried] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { input, errors } = toConnectionInput(values)
  const field = (name: keyof ConnectionValues) => ({
    id: `${id}-${name}`,
    error: tried ? errors?.[name] : undefined,
    required: true,
  })
  const text = (name: keyof ConnectionValues) => ({
    value: values[name],
    onChange: ({ target }: { target: HTMLInputElement }) =>
      setValues((current) => ({ ...current, [name]: target.value })),
  })

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setTried(true)
    setNotice(null)
    if (!input) return
    run({
      method: 'POST',
      path: '/git-connections',
      body: input,
      success: 'Connection added',
      onSuccess: onDone,
      onProblem: setNotice,
    })
  }

  return (
    <form onSubmit={submit} noValidate className="min-w-0 space-y-4">
      <Field {...field('name')} label="Name">
        {(control) => <Input {...control} {...text('name')} placeholder="Octocat, read only" />}
      </Field>
      <Field {...field('owner')} label="GitHub user or organization" hint="Whose repositories the token reaches.">
        {(control) => <Input {...control} {...text('owner')} placeholder="octocat" autoCapitalize="none" />}
      </Field>
      <Field {...field('token')} label="Token">
        {/* Not a password of this site, so no password manager should offer or keep one. */}
        {(control) => <Input {...control} {...text('token')} type="password" autoComplete="new-password" />}
      </Field>
      <FormEnd notice={notice} busy={busy} submit="Add token" />
    </form>
  )
}
