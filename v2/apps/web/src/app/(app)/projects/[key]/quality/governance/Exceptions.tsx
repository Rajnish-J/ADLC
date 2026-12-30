'use client'
import { describeRule, SECRETS_RULE, type PolicyException, type PolicyRule } from '@adlc/contracts'
import { ConfirmDialog } from '../../../../../../components/ConfirmDialog.tsx'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { Button } from '../../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { day } from '../../../../../../lib/format.ts'
import { ExceptionDialog } from './ExceptionDialog.tsx'
import { holdsNow, policiesPath, RULE_KINDS } from './governance.ts'

interface ExceptionsProps {
  projectKey: string
  exceptions: readonly PolicyException[]
  rules: readonly PolicyRule[]
  mayExcept: boolean
  /** The time on the server, so that both sides say the same. */
  now: string
}

export function Exceptions({ projectKey, exceptions, rules, mayExcept, now }: ExceptionsProps) {
  const { busy, run } = useApiAction()
  const holding = exceptions.filter((one) => holdsNow(one, new Date(now)))
  const over = exceptions.filter((one) => !holding.includes(one))
  const protecting = rules.filter(({ kind }) => kind === 'protected_paths')
  const end = ({ id }: PolicyException) =>
    run({
      method: 'DELETE',
      path: `${policiesPath(projectKey)}/exceptions/${id}`,
      success: 'The exception has ended. The rule holds again.',
    })
  const nameOf = ({ ruleId, kind }: PolicyException) => {
    const rule = [SECRETS_RULE, ...rules].find(({ id }) => id === ruleId)
    return rule ? describeRule(rule) : `${kind === 'secrets' ? 'Secrets' : RULE_KINDS[kind]} (this rule is gone)`
  }
  const row = (one: PolicyException, holds: boolean) => (
    <li key={one.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-3">
      <div className="min-w-0 flex-1 basis-64 space-y-1 text-sm">
        <p className="font-medium break-all">{one.path}</p>
        <p className="break-words">{one.reason}</p>
        <p className="text-xs break-words text-muted-foreground">
          {nameOf(one)} {one.fingerprint && 'Only for what was found there. '}By{' '}
          {one.createdBy?.displayName ?? 'a removed user'} on {day(one.createdAt)}.
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        <Badge variant={holds ? 'secondary' : 'outline'}>
          {holds ? `until ${day(one.expiresAt)}` : `ended ${day(one.endedAt ?? one.expiresAt)}`}
        </Badge>
        {holds && mayExcept && (
          <ConfirmDialog
            trigger={
              <Button variant="outline" size="sm" disabled={busy} aria-label={`End now: ${one.path}`}>
                End now
              </Button>
            }
            title="End this exception now?"
            description={`The rule holds for ${one.path} again, also in runs that work now.`}
            confirm="End now"
            onConfirm={() => end(one)}
          />
        )}
      </div>
    </li>
  )
  return (
    <div className="space-y-4">
      {holding.length > 0 ? (
        <ul className="divide-y divide-border/60 rounded-md border">{holding.map((one) => row(one, true))}</ul>
      ) : (
        <p className="text-sm text-muted-foreground">There is no exception now.</p>
      )}
      {mayExcept && protecting.length > 0 && (
        <ExceptionDialog
          projectKey={projectKey}
          rules={protecting}
          trigger={<Button variant="outline">Make an exception for a protected file</Button>}
        />
      )}
      {over.length > 0 && (
        <details>
          <summary className="cursor-pointer rounded-md text-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
            Ended ({over.length})
          </summary>
          <ul className="mt-2 divide-y divide-border/60 rounded-md border">{over.map((one) => row(one, false))}</ul>
        </details>
      )}
    </div>
  )
}
