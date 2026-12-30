// CI and deployments of the repository, as GitHub has them.
import {
  explainDeliveryProblem,
  type CiRun,
  type Delivery,
  type DeliveryPart,
  type Deployment,
  type DeployedEnvironment,
} from '@adlc/contracts'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { minute } from '../../../../../lib/format.ts'
import { Part } from '../stories/[number]/Part.tsx'
import { DebugCiButton } from './DebugCiButton.tsx'
import { ciSign, deploymentSign, shortSha, whyNoDebug } from './environments.ts'
import { SignBadge } from './SignBadge.tsx'

const LINK = 'underline underline-offset-4 hover:no-underline'
const TEXT = 'text-sm text-muted-foreground'

type Repository = NonNullable<Delivery['repository']>

const Away = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noreferrer" className={LINK}>
    {children}
  </a>
)
const Commit = ({ owner, name, sha }: Repository & { sha: string }) => (
  <Away href={`https://github.com/${owner}/${name}/commit/${sha}`}>
    <code className="font-mono">{shortSha(sha)}</code>
  </Away>
)

export function DeliveryParts({ projectKey, delivery }: { projectKey: string; delivery: Delivery }) {
  const { repository, ci, deployments, checkedAt } = delivery
  if (!repository) {
    return (
      <Part title="CI and deployments">
        <p className={TEXT}>
          <Link href={`/projects/${projectKey}/code`} className={LINK}>
            Link a repository on the Code tab
          </Link>{' '}
          to see its builds and deployments here.
        </p>
      </Part>
    )
  }
  const asked = `as of ${minute(checkedAt)}`
  const branch = repository.defaultBranch ?? 'the default branch'
  return (
    <>
      <Part title="CI" count={asked}>
        {ci.problem ? (
          <Problem problem={ci.problem} part="ci" repository={repository} />
        ) : (
          <>
            {ci.state ? (
              <p className="flex flex-wrap items-center gap-2 text-sm">
                <span className="break-all">{branch}</span> <SignBadge {...ciSign(ci.state)} />
              </p>
            ) : (
              <p className={TEXT}>
                Nothing ran on {branch} yet. When the repository has a workflow for GitHub Actions, its runs show up
                here.
              </p>
            )}
            <CiRuns label={`Newest runs on ${branch}`} runs={ci.runs} {...{ projectKey, repository }} />
            {ci.failures.length > 0 && (
              <>
                <h4 className="text-sm font-medium">Failed on other branches</h4>
                <CiRuns label="Failed on other branches" runs={ci.failures} {...{ projectKey, repository }} />
              </>
            )}
          </>
        )}
      </Part>
      <Part title="Deployments" count={asked}>
        {deployments.problem ? (
          <Problem problem={deployments.problem} part="deployments" repository={repository} />
        ) : deployments.environments.length === 0 ? (
          <p className={TEXT}>
            GitHub knows of no deployment. They show up here when a workflow deploys to an environment of the
            repository.
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {deployments.environments.map((environment) => (
              <Deployed key={environment.name} {...{ projectKey, repository, environment }} />
            ))}
          </ul>
        )}
      </Part>
    </>
  )
}

interface ProblemProps {
  problem: Parameters<typeof explainDeliveryProblem>[0]
  part: DeliveryPart
  repository: Repository
}

function Problem({ problem, part, repository }: ProblemProps) {
  const { what, todo } = explainDeliveryProblem(problem, part, repository.connection)
  return (
    <div role="alert" className="space-y-1 text-sm">
      <p>{what}</p>
      <p className="text-muted-foreground">{todo}</p>
    </div>
  )
}

interface CiRunsProps {
  label: string
  runs: CiRun[]
  projectKey: string
  repository: Repository
}

function CiRuns({ label, runs, projectKey, repository }: CiRunsProps) {
  if (runs.length === 0) return null
  return (
    <ul aria-label={label} className="divide-y divide-border/60 rounded-md border">
      {runs.map((run) => {
        const why = whyNoDebug(run)
        return (
          <li key={run.id} className="flex flex-wrap items-start justify-between gap-2 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1 basis-60 space-y-0.5">
              <p className="flex flex-wrap items-center gap-2">
                <Away href={run.url}>{run.workflow}</Away> <SignBadge {...ciSign(run.state)} />
              </p>
              <p className="break-words">{run.title}</p>
              <p className="text-xs break-words text-muted-foreground tabular-nums">
                <Commit {...repository} sha={run.sha} />
                {run.branch && ` on ${run.branch}`}, {minute(run.updatedAt)}
                {run.by && `, by ${run.by}`}
                {run.run && (
                  <>
                    , from the run{' '}
                    <Link href={`/projects/${projectKey}/workflow/runs/${run.run.id}`} className={LINK}>
                      {run.run.workflowName}
                    </Link>
                  </>
                )}
              </p>
              {why && <p className="text-xs text-muted-foreground">{why}</p>}
            </div>
            {run.state === 'failed' && run.run?.canDebug && (
              <DebugCiButton projectKey={projectKey} runId={run.id} workflow={run.workflow} />
            )}
          </li>
        )
      })}
    </ul>
  )
}

interface DeployedProps {
  projectKey: string
  repository: Repository
  environment: DeployedEnvironment
}

function Deployed({ projectKey, repository, environment: { name, current, latest, stories } }: DeployedProps) {
  return (
    <li className="space-y-1.5 py-3 text-sm first:pt-0 last:pb-0">
      <h4 className="font-medium break-all">{name}</h4>
      {current ? <State repository={repository} deployment={current} /> : <p>Nothing is deployed there now.</p>}
      {current &&
        (stories === null ? (
          <p className="text-xs text-muted-foreground">Which stories are in it could not be read.</p>
        ) : stories.length === 0 ? (
          <p className="text-xs text-muted-foreground">None of its last commits comes from a story of this project.</p>
        ) : (
          <ul aria-label={`Stories in ${name}`} className="space-y-0.5">
            {stories.map(({ key, number, title }) => (
              <li key={key} className="break-words">
                <Link href={`/projects/${projectKey}/stories/${number}`} className="hover:underline">
                  {key} {title}
                </Link>
                {latest && (
                  <div className="space-y-0.5">
                    <p className="text-xs text-muted-foreground">The newest attempt:</p>
                    <State repository={repository} deployment={latest} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        ))}
    </li>
  )
}

const State = ({ repository, deployment }: { repository: Repository; deployment: Deployment }) => {
  const { state, sha, ref, since, by, url } = deployment
  return (
    <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
      <SignBadge {...deploymentSign(state)} />
      <span className="text-xs break-words text-muted-foreground tabular-nums">
        <Commit {...repository} sha={sha} />
        {ref !== sha && ` from ${ref}`}, since {minute(since)}
        {by && `, by ${by}`}
        {url && (
          <>
            , <Away href={url}>open</Away>
          </>
        )}
      </span>
    </p>
  )
}
