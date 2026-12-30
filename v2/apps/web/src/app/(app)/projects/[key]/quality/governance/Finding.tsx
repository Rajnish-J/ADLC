// What one rule found, for the Governance page and for the page of a run.
import { describeRule, type AnyRule, type PolicyResult } from '@adlc/contracts'
import type { ReactNode } from 'react'
import { Button } from '../../../../../../components/ui/button.tsx'
import { counted } from '../quality.ts'
import { EffectBadge } from './EffectBadge.tsx'
import { ExceptionDialog } from './ExceptionDialog.tsx'
import { canExcept, LAYERS, placeText, whatHappened } from './governance.ts'

const SHOWN = 5

interface FindingProps {
  result: PolicyResult
  /** Whether a run waits for the decision now. */
  isOpen?: boolean
  /** Where it was found, such as the run. */
  where?: ReactNode
  /** For somebody who may make exceptions: the project, and its rules now. */
  except?: { projectKey: string; rules: readonly AnyRule[] } | null
}

export function Finding({ result, isOpen = false, where, except = null }: FindingProps) {
  const { rule, layer, findings, count, outcome, reason } = result
  const left = findings.filter(({ exceptionId }) => exceptionId === null)
  const more = Math.max(0, count - Math.min(left.length, SHOWN))
  return (
    <li className="space-y-2 px-3 py-3 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1 basis-56">
          <p className="font-medium break-words">{describeRule(rule)}</p>
          <p className="text-xs text-muted-foreground">
            {LAYERS[layer]}
            {where && <>. {where}</>}
          </p>
        </div>
        <EffectBadge effect={rule.effect}>{whatHappened(result, isOpen)}</EffectBadge>
      </div>
      {outcome === 'not_checked' && (
        <p className="break-words">Could not be checked: {reason ?? 'nobody knows why.'}</p>
      )}
      {left.length > 0 && (
        <ul className="space-y-1">
          {left.slice(0, SHOWN).map((finding, at) => (
            <li key={at} className="flex flex-wrap items-center justify-between gap-2">
              <span className="min-w-0 break-all">{placeText(finding)}</span>
              {except && canExcept(result, finding, except.rules) && (
                <ExceptionDialog
                  projectKey={except.projectKey}
                  found={{ rule, finding }}
                  trigger={
                    <Button variant="ghost" size="sm" aria-label={`Make an exception for ${placeText(finding)}`}>
                      Make an exception
                    </Button>
                  }
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <p className="text-xs text-muted-foreground">
          {left.length > 0 ? `And ${more} more.` : `${counted(more, 'time')}.`}
        </p>
      )}
    </li>
  )
}
