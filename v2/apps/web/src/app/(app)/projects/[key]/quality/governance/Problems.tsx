import type { AnyRule, PolicyProblemList } from '@adlc/contracts'
import { PROBLEMS_PAGE } from '@adlc/contracts'
import Link from 'next/link.js'
import { minute } from '../../../../../../lib/format.ts'
import { Finding } from './Finding.tsx'
import { governanceHref } from './governance.ts'

interface ProblemsProps extends PolicyProblemList {
  projectKey: string
  page: number
  /** The run that somebody came from. Only its problems are shown then. */
  runId: string | null
  /** The rules of the project now, for somebody who may make exceptions. */
  exceptRules: readonly AnyRule[] | null
}

const LINK = 'underline underline-offset-4 hover:no-underline'

export function Problems({ projectKey, problems, total, page, runId, exceptRules }: ProblemsProps) {
  const pages = Math.max(1, Math.ceil(total / PROBLEMS_PAGE))
  return (
    <div className="space-y-3">
      {runId && (
        <p className="text-sm">
          Only what was found in the run you came from.{' '}
          <Link href={`${governanceHref(projectKey)}#problems`} className={LINK}>
            Show all runs
          </Link>
        </p>
      )}
      {problems.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          {page > 1 ? 'There is nothing on this page.' : 'No rule found anything.'}
        </p>
      ) : (
        <ul className="divide-y divide-border/60 rounded-md border">
          {problems.map(({ result, run }) => (
            <Finding
              key={result.id}
              result={result}
              isOpen={run.status === 'awaiting_approval'}
              where={
                <>
                  In{' '}
                  <Link href={`/projects/${projectKey}/workflow/runs/${run.id}`} className={LINK}>
                    {run.workflowName}
                  </Link>
                  , {minute(result.createdAt)}
                </>
              }
              except={exceptRules && { projectKey, rules: exceptRules }}
            />
          ))}
        </ul>
      )}
      {(pages > 1 || page > 1) && (
        <nav aria-label="Pages of problems" className="flex items-center justify-between gap-3 text-sm">
          {page > 1 ? (
            <Link href={`${governanceHref(projectKey, runId, page - 1)}#problems`} className={LINK}>
              Newer
            </Link>
          ) : (
            <span />
          )}
          <span className="text-muted-foreground tabular-nums">
            Page {page} of {pages}
          </span>
          {page < pages ? (
            <Link href={`${governanceHref(projectKey, runId, page + 1)}#problems`} className={LINK}>
              Older
            </Link>
          ) : (
            <span />
          )}
        </nav>
      )}
    </div>
  )
}
