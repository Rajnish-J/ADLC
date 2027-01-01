// The open pull requests of the repository, as GitHub has them.
import { explainDeliveryProblem, type PullRequestList } from '@adlc/contracts'
import { Badge } from '../../../../../components/ui/badge.tsx'
import { minute } from '../../../../../lib/format.ts'
import { ciSign } from '../environments/environments.ts'
import { SignBadge } from '../environments/SignBadge.tsx'
import { Part } from '../stories/[number]/Part.tsx'
import type { CodeControls } from './code.ts'
import { MergeDialog } from './MergeDialog.tsx'
import { PullRequestDialog } from './PullRequestDialog.tsx'
import type { PullValues } from './pullRequests.ts'

interface PullRequestsProps {
  projectKey: string
  list: PullRequestList
  controls: CodeControls
  /** What the form for a new one starts with. */
  start: PullValues
  branches: string[]
  returnTo: string
}

export function PullRequests({ projectKey, list, controls, start, branches, returnTo }: PullRequestsProps) {
  const { problem, connection, pullRequests, more, checksProblem, checkedAt } = list
  const why = problem && explainDeliveryProblem(problem, 'pull_requests', connection)
  return (
    <Part title="Pull requests" count={`as of ${minute(checkedAt)}`}>
      {why ? (
        <div role="alert" className="space-y-1 text-sm">
          <p>{why.what}</p>
          <p className="text-muted-foreground">{why.todo}</p>
        </div>
      ) : pullRequests.length === 0 ? (
        <p className="text-sm text-muted-foreground">No pull request is open.</p>
      ) : (
        <ul aria-label="Open pull requests" className="divide-y divide-border/60 rounded-md border">
          {pullRequests.map((pull) => (
            <li key={pull.number} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
              <div className="min-w-0 flex-1 basis-60 space-y-0.5">
                <p className="flex flex-wrap items-center gap-2">
                  <a
                    href={pull.url}
                    target="_blank"
                    rel="noreferrer"
                    className="min-w-0 break-words underline underline-offset-4 hover:no-underline"
                  >
                    #{pull.number} {pull.title}
                    <span className="sr-only"> (on GitHub, in a new tab)</span>
                  </a>
                  {pull.draft && <Badge variant="secondary">draft</Badge>}
                  {pull.isFork && <Badge variant="outline">from a fork</Badge>}
                  {pull.checks ? (
                    <SignBadge {...ciSign(pull.checks)} text={`checks ${ciSign(pull.checks).text}`} />
                  ) : (
                    !checksProblem && <span className="text-xs text-muted-foreground">no checks known</span>
                  )}
                </p>
                <p className="text-xs break-words text-muted-foreground tabular-nums">
                  {pull.head} into {pull.base}, {minute(pull.updatedAt)}
                  {pull.by && `, by ${pull.by}`}
                </p>
              </div>
              {controls.mergePull && <MergeDialog projectKey={projectKey} pull={pull} returnTo={returnTo} />}
            </li>
          ))}
        </ul>
      )}
      {more && <p className="text-xs text-muted-foreground">GitHub has more. These changed last.</p>}
      {checksProblem && (
        <p className="text-xs text-muted-foreground">
          The checks are not known. {explainDeliveryProblem(checksProblem, 'ci', connection).todo}
        </p>
      )}
      {controls.openPull && (
        <PullRequestDialog projectKey={projectKey} start={start} branches={branches} returnTo={returnTo} />
      )}
    </Part>
  )
}
