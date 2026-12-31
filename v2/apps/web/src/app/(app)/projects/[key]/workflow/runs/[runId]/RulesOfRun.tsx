// Which rules were checked in a run and what they found. When one of them stopped the run, it says what to do now.
import { can, type Actor, type Member, type PolicyResult, type Run } from '@adlc/contracts'
import Link from 'next/link.js'
import { Finding } from '../../../quality/governance/Finding.tsx'
import { governanceHref, isProblem, latest, stoppedBy } from '../../../quality/governance/governance.ts'
import { counted } from '../../../quality/quality.ts'
import { recordingHref } from '../../../recordings/recordings.ts'
import { Part } from '../../../stories/[number]/Part.tsx'

interface RulesOfRunProps {
  projectKey: string
  actor: Actor
  run: Pick<Run, 'id' | 'status'>
  results: readonly PolicyResult[]
  members: readonly Member[]
}

const LINK = 'underline underline-offset-4 hover:no-underline'
const ASKED = 3

/** The people who can change a rule or make an exception. */
export function whomToAsk(members: readonly Member[]): string {
  const names = members
    .filter(({ role }) => role !== 'developer' && role !== 'viewer')
    .map(({ user }) => user.displayName)
  if (names.length === 0) return 'an org admin'
  const shown = names.slice(0, ASKED)
  return `${shown.join(', ')}${names.length > ASKED ? ' or another owner or lead' : ''}`
}

export function RulesOfRun({ projectKey, actor, run, results, members }: RulesOfRunProps) {
  if (results.length === 0) return null
  const last = latest(results)
  const problems = last.filter(isProblem)
  const stopped = run.status === 'failed' ? stoppedBy(results) : []
  const stepId = stopped[0]?.stepId ?? null
  const isOwn = stopped.length > 0 && stopped.every(({ layer }) => layer === 'person')
  return (
    <Part title="Rules" count={counted(new Set(last.map(({ rule }) => rule.id)).size, 'rule checked', 'rules checked')}>
      {stopped.length > 0 && (
        <div className="space-y-2 rounded-md border border-destructive/40 p-3 text-sm">
          <p className="font-medium">
            {counted(stopped.length, 'rule')} stopped this run. The changed files are still on the computer.
          </p>
          <p>
            {can(actor, 'policy.except')
              ? 'You can change the rule or make an exception.'
              : isOwn
                ? 'It is a rule of the person who started the run, who can change it.'
                : `If the change is right, ask ${whomToAsk(members)} for an exception.`}{' '}
            Then try again
            {stepId ? (
              <>
                {' '}
                <Link href={recordingHref(projectKey, run.id, { step: stepId })} className={LINK}>
                  from this step
                </Link>
                .
              </>
            ) : (
              '.'
            )}
          </p>
        </div>
      )}
      {problems.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing was found.</p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-md border">
          {problems.map((result) => (
            <Finding key={result.id} result={result} isOpen={run.status === 'awaiting_approval'} />
          ))}
        </ul>
      )}
      <p className="text-sm">
        <Link href={governanceHref(projectKey, run.id)} className={LINK}>
          {can(actor, 'policy.except') && problems.length > 0
            ? 'Change the rules or make an exception'
            : 'See all rules'}
        </Link>
      </p>
    </Part>
  )
}
