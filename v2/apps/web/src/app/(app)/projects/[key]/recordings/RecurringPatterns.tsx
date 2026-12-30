// Mistakes that came back in several runs. It names agents and workflows, never people.
import type { RecurringPattern, RecurringPatternList } from '@adlc/contracts'
import { CircleCheck } from 'lucide-react'
import Link from 'next/link.js'
import { EmptyState } from '../../../../../components/EmptyState.tsx'
import { RowList } from '../../../../../components/RowList.tsx'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { minute } from '../../../../../lib/format.ts'
import { harnessName } from '../../../../../lib/harnesses.ts'
import { PatternActions, type PatternHelp } from './PatternActions.tsx'
import { PATTERN_WORDS } from './patterns.ts'
import { counted, recordingHref } from './recordings.ts'

const RUNS_SHOWN = 5

interface RecurringPatternsProps extends PatternHelp {
  projectKey: string
  list: RecurringPatternList
}

export function RecurringPatterns({ projectKey, list: { runs, patterns }, ...help }: RecurringPatternsProps) {
  if (patterns.length === 0) {
    return (
      <EmptyState icon={CircleCheck} title="No mistake came back">
        {runs === 0
          ? 'It needs runs that are over. Then the same mistake in several of them shows here.'
          : `Rules looked at the last ${counted(runs, 'run')} and found no mistake in more than one of them.`}
      </EmptyState>
    )
  }
  return (
    <div className="space-y-3">
      <p className="max-w-3xl text-sm text-muted-foreground">
        Rules looked at {runs === 1 ? 'the last run' : `the last ${runs} runs`}. Better instructions help more than
        correcting each result.
      </p>
      <RowList>
        {patterns.map((pattern) => (
          <li key={`${pattern.kind} ${pattern.subject}`} className="space-y-2 px-3 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={pattern.kind === 'tests_removed' ? 'destructive' : 'outline'}>
                {PATTERN_WORDS[pattern.kind]}
              </Badge>
              <span className="text-xs text-muted-foreground tabular-nums">{factsOf(pattern, runs)}</span>
            </div>
            <p className="text-sm break-words">{pattern.text}</p>
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground tabular-nums">
              {pattern.runs.slice(0, RUNS_SHOWN).map(({ id, seq, createdAt }) => (
                <Link
                  key={id}
                  href={recordingHref(projectKey, id, seq === null ? undefined : { seq })}
                  className="underline underline-offset-4 hover:no-underline"
                >
                  {minute(createdAt)}
                </Link>
              ))}
              {pattern.runs.length > RUNS_SHOWN && <span>and {pattern.runs.length - RUNS_SHOWN} more</span>}
            </p>
            <PatternActions projectKey={projectKey} pattern={pattern} agentSlugs={pattern.agentSlugs} {...help} />
          </li>
        ))}
      </RowList>
    </div>
  )
}

function factsOf({ runs, agentSlugs, harnesses, workflows }: RecurringPattern, all: number): string {
  return [
    `in ${runs.length} of ${counted(all, 'run')}`,
    ...(agentSlugs.length > 0 ? [`agent ${agentSlugs.join(', ')}`] : []),
    ...harnesses.map(harnessName),
    ...(workflows.length > 0 ? [`workflow ${workflows.join(', ')}`] : []),
  ].join(', ')
}
