// What the rules would have done to runs that are over.
import { describeRule, type PolicyPreview, type PolicyRule } from '@adlc/contracts'
import Link from 'next/link.js'
import { Badge } from '../../../../../../components/ui/badge.tsx'
import { minute } from '../../../../../../lib/format.ts'
import { recordingHref } from '../../recordings/recordings.ts'
import { EffectBadge } from './EffectBadge.tsx'
import { PREVIEW_EFFECTS, previewText } from './governance.ts'

interface PreviewProps {
  projectKey: string
  preview: PolicyPreview
  /** The rules that were tried. */
  rules: readonly PolicyRule[]
}

export function Preview({ projectKey, preview, rules }: PreviewProps) {
  const { runs } = preview
  const told = runs.filter((run) => run.rules.length > 0)
  return (
    <section aria-label="What the rules would have done" className="space-y-3 rounded-md border bg-muted/30 p-3">
      <p role="status" className="text-sm font-medium">
        {runs.length === 0 ? 'No run has ended yet, so there is nothing to try the rules on.' : previewText(preview)}
      </p>
      {told.length > 0 && (
        <ul className="max-h-96 divide-y divide-border/60 overflow-y-auto rounded-md border bg-card">
          {told.map(({ id, workflowName, finishedAt, effect, rules: said }) => (
            <li key={id} className="space-y-2 px-3 py-3 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <Link href={recordingHref(projectKey, id)} className="font-medium hover:underline">
                  {workflowName}, {minute(finishedAt)}
                </Link>
                {effect ? (
                  <EffectBadge effect={effect}>{PREVIEW_EFFECTS[effect]}</EffectBadge>
                ) : (
                  <Badge variant="outline">not everything is known</Badge>
                )}
              </div>
              <ul className="space-y-1.5">
                {said.map(({ ruleId, outcome, paths, count, reason }) => {
                  const rule = rules.find((one) => one.id === ruleId)
                  return (
                    <li key={ruleId} className="space-y-0.5">
                      <p className="break-words">{rule && describeRule(rule)}</p>
                      <p className="text-xs break-words text-muted-foreground">
                        {outcome === 'cannot_tell' && 'Cannot tell. '}
                        {reason}
                        {paths.length > 0 && ` ${paths.join(', ')}${count > paths.length ? ' and more' : ''}`}
                      </p>
                    </li>
                  )
                })}
              </ul>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">
        This looks at up to 20 runs, and at what is kept of them. A new run is checked more closely. Nothing was saved
        or changed.
      </p>
    </section>
  )
}
