import {
  runLinkFor,
  type Actor,
  type DebugSessionSummary,
  type Member,
  type ProjectRepository,
  type RunChanges,
  type RunDetail,
  type RunStep,
  type StepContext,
  type Story,
} from '@adlc/contracts'
import Link from 'next/link.js'
import type { ReactNode } from 'react'
import { RunStatusBadge, StepStatusBadge } from '../../../../../../../components/RunChips.tsx'
import { Badge } from '../../../../../../../components/ui/badge.tsx'
import { ScrollArea } from '../../../../../../../components/ui/scroll-area.tsx'
import { statusByNode, type NodeStatus } from '../../../../../../../components/workflow/flow.ts'
import { KINDS } from '../../../../../../../components/workflow/kinds.ts'
import { WorkflowCanvas } from '../../../../../../../components/workflow/WorkflowCanvas.tsx'
import { duration, minute, words } from '../../../../../../../lib/format.ts'
import { PullRequestDialog } from '../../../code/PullRequestDialog.tsx'
import { pullOfRun } from '../../../code/pullRequests.ts'
import { contextHref } from '../../../context/context.ts'
import { INSIGHTS } from '../../../insights.ts'
import { stoppedBy, waitingFor } from '../../../quality/governance/governance.ts'
import { compareHref, recordingHref } from '../../../recordings/recordings.ts'
import { Part } from '../../../stories/[number]/Part.tsx'
import { ApprovalCard } from './ApprovalCard.tsx'
import { EnvironmentWait } from './EnvironmentWait.tsx'
import { Feedback } from './Feedback.tsx'
import { LongText } from './LongText.tsx'
import { RulesOfRun } from './RulesOfRun.tsx'
import {
  describeChange,
  describeContext,
  describeEvent,
  describePatch,
  describeTokens,
  evaluationsByStep,
  timeline,
} from './run.ts'
import { WhyItFailed } from './WhyItFailed.tsx'

interface RunViewProps {
  projectKey: string
  actor: Actor
  detail: RunDetail
  /** The story the run works on. Null for a run without one. */
  story: (Pick<Story, 'key' | 'number' | 'title'> & Partial<Pick<Story, 'description'>>) | null
  /** The linked repository, when the person may open a pull request for the work of the run. */
  repository?: Pick<ProjectRepository, 'defaultBranch'> | null
  members: Member[]
  /** The debug sessions of the run, the newest first. */
  debugSessions: DebugSessionSummary[]
}

const LINK = 'underline underline-offset-4 hover:no-underline'

const nameOf = (step: RunStep) => step.label || step.nodeId

export function RunView({ projectKey, actor, detail, story, repository, members, debugSessions }: RunViewProps) {
  const {
    run,
    steps,
    events,
    eventsTruncated,
    evaluations,
    changes,
    contexts,
    feedback,
    policyResults,
    environmentWait,
  } = detail
  const names = new Map(members.map(({ user }) => [user.id, user.displayName]))
  const personOf = (id: string | null) => (id && names.get(id)) || 'someone who is not a member now'
  const pending = run.pendingApproval
  const statusOf = (step: RunStep): NodeStatus => (step.stepId === pending?.stepId ? 'waiting' : step.status)
  const verdicts = evaluationsByStep(steps, evaluations)
  const isOver = run.status === 'completed' || run.status === 'failed'
  /** Then the rules come first, because they say why. */
  const isStopped = run.status === 'failed' && stoppedBy(policyResults).length > 0
  const pull = repository ? pullOfRun(detail, story, repository.defaultBranch) : null
  const rules = <RulesOfRun projectKey={projectKey} actor={actor} run={run} results={policyResults} members={members} />
  return (
    <>
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-xl font-semibold tracking-tight break-words">{run.workflowName}</h2>
          <RunStatusBadge status={run.status} />
        </div>
        {events.length > 0 && (
          <p className="text-sm">
            <Link href={recordingHref(projectKey, run.id)} className={LINK}>
              Open the recording
            </Link>
            {run.parentRunId && (
              <>
                . It tried again from an earlier run.{' '}
                <Link href={compareHref(projectKey, run.parentRunId, run.id)} className={LINK}>
                  Compare the two
                </Link>
              </>
            )}
          </p>
        )}
        {story && (
          <p className="text-sm break-words">
            <Link href={`/projects/${projectKey}/stories/${story.number}`} className="hover:underline">
              {story.key} {story.title}
            </Link>
          </p>
        )}
        {run.prompt && <p className="max-w-3xl text-sm break-words whitespace-pre-wrap">{run.prompt}</p>}
        {run.status === 'requested' && (
          <p role="status" className="text-sm text-muted-foreground">
            Waiting for a VS Code window to pick it up.
            {/* Only the person who started it can. */}
            {run.userId === actor.userId && (
              <>
                {' '}
                <a href={runLinkFor(projectKey, run.id)} className="text-foreground underline underline-offset-4">
                  Open in VS Code
                </a>
              </>
            )}
          </p>
        )}
        {run.error && (
          <p role="alert" className="text-sm break-words text-destructive">
            {run.error}
          </p>
        )}
      </div>
      {environmentWait && !isOver && (
        <EnvironmentWait projectKey={projectKey} actor={actor} run={run} check={environmentWait.check} />
      )}
      {pending && (
        <ApprovalCard
          key={`${pending.stepId} ${pending.kind}`}
          path={`/projects/${projectKey}/runs/${run.id}`}
          actor={actor}
          pending={pending}
          starterId={run.userId}
          results={waitingFor(policyResults, pending.stepId)}
        />
      )}
      {isStopped && rules}
      <WhyItFailed projectKey={projectKey} actor={actor} run={run} sessions={debugSessions} />
      <WorkflowCanvas spec={run.specSnapshot} statuses={statusByNode(steps, pending)} />
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <Part title="Steps" count={steps.length > 0 ? `${steps.length} so far` : ''}>
            {steps.length === 0 ? (
              <Nothing>No step has started yet.</Nothing>
            ) : (
              <ol className="divide-y divide-border/60">
                {steps.map((step) => (
                  <li key={step.stepId} className="space-y-2 py-3 first:pt-0 last:pb-0">
                    <Step
                      step={step}
                      status={statusOf(step)}
                      personOf={personOf}
                      projectKey={projectKey}
                      contexts={contexts.filter(({ stepId }) => stepId === step.stepId)}
                    />
                  </li>
                ))}
              </ol>
            )}
          </Part>
          {verdicts.length > 0 && (
            <Part title="Evaluations">
              {verdicts.map(({ step, evaluations }) => (
                <div key={step.stepId} className="space-y-2">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <h4 className="font-medium">{nameOf(step)}</h4>
                    {step.gatePass !== null && <Verdict pass={step.gatePass} />}
                  </div>
                  {step.gateReason && <p className="text-sm break-words">{step.gateReason}</p>}
                  <ul className="divide-y divide-border/60 rounded-md border">
                    {evaluations.map(({ evaluator, score, threshold, pass, required, reason, details }) => (
                      <li key={evaluator} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
                        <div className="min-w-0">
                          <p>
                            {words(evaluator)}
                            {!required && <span className="text-muted-foreground"> (advisory)</span>}
                          </p>
                          {reason && <p className="text-xs break-words text-muted-foreground">{reason}</p>}
                          {typeof details?.sessionId === 'string' && (
                            <Link
                              href={`/projects/${projectKey}/debug/${details.sessionId}`}
                              className="text-xs underline underline-offset-4 hover:no-underline"
                            >
                              Why the tests failed
                            </Link>
                          )}
                        </div>
                        <span className="flex shrink-0 items-center gap-2 text-xs text-muted-foreground tabular-nums">
                          {score !== null && `${score}${threshold === null ? '' : `, needs ${threshold}`}`}
                          <Verdict pass={pass} />
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </Part>
          )}
          {!isStopped && rules}
          {changes && <Changes changes={changes} />}
          {pull && (
            <Part title="Pull request">
              <p className="text-sm text-muted-foreground">
                The branch has to be on GitHub first. Push it when the run did not.
              </p>
              <PullRequestDialog
                projectKey={projectKey}
                start={pull}
                branches={[]}
                returnTo={`/projects/${projectKey}/workflow/runs/${run.id}`}
              />
            </Part>
          )}
        </div>
        <div className="min-w-0 space-y-4">
          <Part title="Details">
            <dl className="space-y-3 text-sm">
              <Detail name="Started by">
                {run.userId ? personOf(run.userId) : 'a removed user'}, {minute(run.createdAt)}
              </Detail>
              {run.startedAt && run.finishedAt && (
                <Detail name="Took">{duration(run.startedAt, run.finishedAt)}</Detail>
              )}
              <Detail name="Harness">{run.harness ?? 'None'}</Detail>
              {run.model && <Detail name="Model">{run.model}</Detail>}
              <Detail name="Tokens">{describeTokens(run, steps)}</Detail>
              {run.workflowId && (
                <Detail name="Workflow">
                  <Link href={`/projects/${projectKey}/workflow/${run.workflowId}`} className="hover:underline">
                    {run.workflowName}
                  </Link>
                  {run.workflowVersion && `, version ${run.workflowVersion}`}
                </Detail>
              )}
            </dl>
          </Part>
          {isOver && <Feedback path={`/projects/${projectKey}/runs/${run.id}`} feedback={feedback} />}
          <Part title="Insights">
            <ul className="space-y-2 text-sm">
              {INSIGHTS.map(
                ({ label, path, ofRun }) =>
                  ofRun && (
                    <li key={path}>
                      <Link href={`/projects/${projectKey}${path}?run=${run.id}`} className="hover:underline">
                        {label}
                      </Link>
                      <p className="text-xs text-muted-foreground">{ofRun}</p>
                    </li>
                  ),
              )}
            </ul>
          </Part>
          <Timeline steps={steps} statusOf={statusOf} />
          <Part title="Events">
            {events.length === 0 ? (
              <Nothing>Nothing has happened yet.</Nothing>
            ) : (
              <>
                {eventsTruncated && (
                  <p className="text-xs text-muted-foreground">Only the latest {events.length} events are shown.</p>
                )}
                <ScrollArea viewportClassName="max-h-96">
                  <ol className="space-y-3 pr-3">
                    {events.map((event) => (
                      <li key={event.seq} className="text-sm">
                        <p className="break-words">{describeEvent(event)}</p>
                        <p className="text-xs text-muted-foreground tabular-nums">{minute(event.at)}</p>
                      </li>
                    ))}
                  </ol>
                </ScrollArea>
              </>
            )}
          </Part>
        </div>
      </div>
    </>
  )
}

interface StepProps {
  step: RunStep
  status: NodeStatus
  personOf: (id: string | null) => string
  contexts: StepContext[]
  projectKey: string
}

function Step({ step, status, personOf, contexts, projectKey }: StepProps) {
  const { approval, skills, skillsUsed, changedFiles } = step
  const used = new Set(skillsUsed.map(({ slug }) => slug))
  const facts = [
    KINDS[step.kind].name,
    step.agentSlug,
    step.harness,
    step.model,
    step.startedAt && step.finishedAt && duration(step.startedAt, step.finishedAt),
    step.toolCalls !== null && `${step.toolCalls} tool calls`,
    step.tokensIn !== null && `${step.tokensIn} tokens in`,
    step.tokensOut !== null && `${step.tokensOut} tokens out`,
  ]
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h4 className="text-sm font-medium break-words">{nameOf(step)}</h4>
          <p className="text-xs break-words text-muted-foreground tabular-nums">{facts.filter(Boolean).join(', ')}</p>
        </div>
        <StepStatusBadge status={status} />
      </div>
      {approval && (
        <p className="text-sm break-words">
          {approval.approved ? 'Approved' : 'Rejected'} by {personOf(approval.decidedBy)}
          {approval.comment && `: ${approval.comment}`}
        </p>
      )}
      {step.error && <p className="text-sm break-words text-destructive">{step.error}</p>}
      {(skills.length > 0 || used.size > 0) && (
        <p className="flex flex-wrap items-center gap-1 text-xs text-muted-foreground">
          Skills:
          {[...new Set([...skills, ...used])].map((slug) => (
            <Badge key={slug} variant={used.has(slug) ? 'secondary' : 'outline'}>
              {slug}
              {used.has(slug) ? ' used' : ''}
            </Badge>
          ))}
        </p>
      )}
      {contexts.map((context) => (
        <p key={context.purpose} className="text-sm break-words text-muted-foreground">
          {describeContext(context)}
          {context.packageId && (
            <>
              {' '}
              <Link
                href={contextHref(projectKey, { package: context.packageId, run: step.runId })}
                className="underline underline-offset-4 hover:text-foreground"
              >
                See what it got
              </Link>
            </>
          )}
        </p>
      ))}
      {step.plan && <LongText label="Plan" text={step.plan} />}
      {step.output && <LongText label="Output" text={step.output} />}
      {changedFiles.length > 0 && (
        <LongText label={`Changed files (${changedFiles.length})`} text={changedFiles.join('\n')} />
      )}
      <p className="text-xs text-muted-foreground">
        <Link
          href={recordingHref(projectKey, step.runId, { step: step.stepId })}
          aria-label={`Open ${nameOf(step)} in the recording`}
          className={LINK}
        >
          Open in the recording
        </Link>
      </p>
    </>
  )
}

const BAR: Record<NodeStatus, string> = {
  running: 'bg-sky-500 dark:bg-sky-400',
  waiting: 'bg-amber-500 dark:bg-amber-400',
  succeeded: 'bg-emerald-500 dark:bg-emerald-400',
  failed: 'bg-rose-500 dark:bg-rose-400',
  blocked: 'bg-rose-500 dark:bg-rose-400',
  skipped: 'bg-slate-500 dark:bg-slate-400',
}

function Timeline({ steps, statusOf }: { steps: RunStep[]; statusOf: (step: RunStep) => NodeStatus }) {
  const bars = timeline(steps)
  return (
    <Part title="Timeline">
      {bars.length === 0 ? (
        <Nothing>No step has started yet.</Nothing>
      ) : (
        <ol className="space-y-2">
          {bars.map(({ step, left, width }) => (
            <li key={step.stepId} className="space-y-1 text-xs">
              <p className="flex justify-between gap-2">
                <span className="truncate">{nameOf(step)}</span>
                <span className="shrink-0 text-muted-foreground tabular-nums">
                  {step.finishedAt ? duration(step.startedAt!, step.finishedAt) : statusOf(step)}
                </span>
              </p>
              <div aria-hidden className="h-1.5 rounded-full bg-muted">
                <div
                  className={`h-full min-w-1.5 rounded-full ${BAR[statusOf(step)]}`}
                  // Kept inside the track, also when a step took no time at the very end.
                  style={{ marginLeft: `min(${left}%, 100% - 0.375rem)`, width: `${width}%` }}
                />
              </div>
            </li>
          ))}
        </ol>
      )}
    </Part>
  )
}

function Changes({ changes }: { changes: RunChanges }) {
  const { branch, files, filesTruncated, additions, deletions, commits, patch } = changes
  const aboutPatch = describePatch(changes)
  const count = `${files.length}${filesTruncated ? ' or more' : ''} files, +${additions} −${deletions}`
  return (
    <Part title="Changes" count={count}>
      <p className="text-sm break-words text-muted-foreground">
        Everything that changed in the folder since the run began there{branch && `, on branch ${branch}`}
      </p>
      {files.length > 0 && (
        <ul className="divide-y divide-border/60 rounded-md border text-sm">
          {files.map((file) => (
            <li key={file.path} className="flex items-center justify-between gap-3 px-3 py-2">
              <span className="min-w-0 break-all">{file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}</span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">{describeChange(file)}</span>
            </li>
          ))}
        </ul>
      )}
      {patch && <LongText label="What changed in the files" text={patch} />}
      {aboutPatch && <p className="text-xs text-muted-foreground">{aboutPatch}</p>}
      {commits.length > 0 && (
        <ul className="space-y-1 text-sm">
          {commits.map(({ sha, message }) => (
            <li key={sha} className="truncate">
              <span className="font-mono text-xs text-muted-foreground">{sha.slice(0, 7)}</span>{' '}
              {message.split('\n')[0]}
            </li>
          ))}
        </ul>
      )}
    </Part>
  )
}

const Verdict = ({ pass }: { pass: boolean }) =>
  pass ? <Badge variant="secondary">passed</Badge> : <Badge variant="destructive">failed</Badge>

const Nothing = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>

function Detail({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <dt className="text-xs text-muted-foreground">{name}</dt>
      <dd className="break-words tabular-nums">{children}</dd>
    </div>
  )
}
