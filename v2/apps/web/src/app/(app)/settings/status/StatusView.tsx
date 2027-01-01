import type { PlatformStatus } from '@adlc/contracts'
import Link from 'next/link.js'
import { Badge } from '../../../../components/ui/badge.tsx'
import { RowList } from '../../../../components/RowList.tsx'
import { minute } from '../../../../lib/format.ts'
import { limitName, limitText, noteOf, PARTS, STATES, summaryOf } from './status.ts'

const VARIANTS = { good: 'secondary', quiet: 'outline', bad: 'destructive', off: 'outline' } as const

export function StatusView({ status }: { status: PlatformStatus }) {
  return (
    <>
      <p role="status" className="text-sm">
        {summaryOf(status)} <span className="text-muted-foreground">Looked at {minute(status.checkedAt)}.</span>
      </p>
      <section aria-labelledby="status-parts" className="space-y-3">
        <h2 id="status-parts" className="text-base font-medium">
          Parts
        </h2>
        <RowList>
          {status.parts.map(({ id, state }) => {
            const { name, about, without, settings } = PARTS[id]
            const note = noteOf(id, status)
            const isOff = state === 'missing' || state === 'down'
            return (
              <li key={id} className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1 px-3 py-2">
                <div className="min-w-0 flex-1 basis-64 space-y-1">
                  <p className="text-sm font-medium">{name}</p>
                  <p className="text-xs text-muted-foreground">
                    {about} {note}
                    {id === 'ai' && (
                      <>
                        {' '}
                        <Link href="/settings/providers" className="underline underline-offset-4 hover:no-underline">
                          See the providers
                        </Link>
                      </>
                    )}
                  </p>
                  {isOff && <p className="text-xs">Without it, {without}</p>}
                  {isOff && (
                    <p className="text-xs text-muted-foreground">
                      {state === 'missing' ? 'Set' : 'Check'} on the server:{' '}
                      <span className="font-mono break-words">{settings.join(', ')}</span>
                    </p>
                  )}
                </div>
                <Badge variant={VARIANTS[STATES[state].tone]}>{STATES[state].text}</Badge>
              </li>
            )
          })}
        </RowList>
      </section>
      <section aria-labelledby="status-limits" className="space-y-3">
        <h2 id="status-limits" className="text-base font-medium">
          Limits in use
        </h2>
        <p className="text-sm text-muted-foreground">
          For each person, unless it says something else. Who asks more often has to wait.
        </p>
        <dl className="divide-y divide-border/60 rounded-md border bg-card/80 text-sm">
          {status.limits.map((limit) => (
            <div key={limit.id} className="flex flex-wrap justify-between gap-x-3 px-3 py-2">
              <dt>{limitName(limit.id)}</dt>
              <dd className="text-muted-foreground tabular-nums">{limitText(limit)}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  )
}
