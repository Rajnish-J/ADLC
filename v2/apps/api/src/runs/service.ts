// Runs. The gateway reads them from the database, but the orchestrator owns their lifecycle: every change checks the
// caller's permission here, asks the orchestrator, and records what it accepted.
//
// The audit entry is written after the orchestrator answers, not in the transaction of the change, which happens in
// another process.
import {
  PendingApprovalSchema,
  RUN_DETAIL_EVENTS_MAX,
  type ApproveRunInput,
  type CancelRunInput,
  type ClaimRunInput,
  type Me,
  type MyRunList,
  type MyRunListQuery,
  type NextAssignment,
  type NextAssignmentInput,
  type RetryRunInputSchema,
  RunSchema,
  type Run,
  type RunDetail,
  type RunList,
  type RunListQuery,
  storyKey,
  type StartRunInput,
  type SubmitAssignmentInput,
  can,
} from '@adlc/contracts'
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import { withContext } from '../context/steps.js'
import type { Db } from '../db/client.js'
import {
  policyResults,
  runChanges,
  runEvaluations,
  runEvents,
  runs,
  runSteps,
  stories,
  storyTasks,
  workflows,
} from '../db/schema.js'
import { environmentWaitOf } from '../environments/service.js'
import { forbidden, HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { orchestratorUnavailable, type OrchestratorClient } from '../orchestrator/client.js'
import { auditEntry, listProjects, type Caller } from '../projects/service.js'
import { findStory, numberFrom } from '../stories/common.js'
import { announceRun } from './announce.js'
import { opinionsOn } from './opinions.js'
import { toChanges, toContexts, toEvaluation, toEvent, toPolicyResult, toRun, toStep } from './present.js'

/** What a change of a run needs. `orchestrator` is null when the API runs without one. */
export interface RunDeps {
  db: Db
  bus: EventBus
  orchestrator: OrchestratorClient | null
}

/** A run of the project. A try of a benchmark is there only for those who may see benchmarks. */
export async function findRun(db: Db, { project, actor }: ProjectAccess, runId: string) {
  // Anything but a uuid would make the database fail.
  const id = RunSchema.shape.id.safeParse(runId)
  const [run] = id.success
    ? await db
        .select()
        .from(runs)
        .where(and(eq(runs.id, id.data), eq(runs.projectId, project.id)))
    : []
  if (!run || (run.purpose === 'benchmark' && !can(actor, 'quality.view'))) throw notFound('There is no such run.')
  return run
}

export async function listRuns(db: Db, me: Me, key: string, query: RunListQuery): Promise<RunList> {
  const { project } = await loadProjectAccess(db, me, key)
  const { status, storyNumber, limit, before } = query
  const story = storyNumber
    ? db
        .select({ id: stories.id })
        .from(stories)
        .where(and(eq(stories.projectId, project.id), eq(stories.number, storyNumber)))
    : null
  // Compared in the database, which keeps more of a time than JavaScript does.
  const older = before
    ? sql`(${runs.createdAt}, ${runs.id}) < (select created_at, id from runs where id = ${before} and project_id = ${project.id})`
    : undefined
  const rows = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.projectId, project.id),
        eq(runs.purpose, 'work'),
        status ? eq(runs.status, status) : undefined,
        story ? inArray(runs.storyId, story) : undefined,
        older,
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    // One more than asked for tells whether there is an older page.
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  return { runs: page.map(toRun), nextCursor: rows.length > limit ? page.at(-1)!.id : null }
}

/** The latest runs in every active project the caller may see. */
export async function listMyRuns(db: Db, me: Me, { limit }: MyRunListQuery): Promise<MyRunList> {
  const { projects } = await listProjects(db, me)
  const keys = new Map(projects.map(({ project }) => [project.id, project.key]))
  if (keys.size === 0) return { runs: [] }
  const rows = await db
    .select({ run: runs, story: { number: stories.number, title: stories.title } })
    .from(runs)
    .leftJoin(stories, eq(stories.id, runs.storyId))
    .where(and(inArray(runs.projectId, [...keys.keys()]), eq(runs.purpose, 'work')))
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(limit)
  return {
    runs: rows.map(({ run, story }) => {
      const projectKey = keys.get(run.projectId)!
      return {
        run: toRun(run),
        projectKey,
        story: story && { key: storyKey(projectKey, story.number), title: story.title },
      }
    }),
  }
}

export async function getRun(db: Db, me: Me, key: string, runId: string): Promise<RunDetail> {
  const access = await loadProjectAccess(db, me, key)
  const run = await findRun(db, access, runId)
  const [steps, events, evaluations, [changes], contexts, feedback, policies, environmentWait] = await Promise.all([
    db.select().from(runSteps).where(eq(runSteps.runId, run.id)).orderBy(asc(runSteps.seq)),
    db
      .select()
      .from(runEvents)
      .where(eq(runEvents.runId, run.id))
      .orderBy(desc(runEvents.seq))
      .limit(RUN_DETAIL_EVENTS_MAX + 1),
    db
      .select()
      .from(runEvaluations)
      .where(eq(runEvaluations.runId, run.id))
      .orderBy(asc(runEvaluations.createdAt), asc(runEvaluations.stepId), asc(runEvaluations.evaluator)),
    db.select().from(runChanges).where(eq(runChanges.runId, run.id)),
    // Apart from the others, of which only the latest are read.
    db
      .select({ type: runEvents.type, stepId: runEvents.stepId, data: runEvents.data })
      .from(runEvents)
      .where(and(eq(runEvents.runId, run.id), inArray(runEvents.type, ['context.given', 'context.missing'])))
      .orderBy(asc(runEvents.seq)),
    opinionsOn(db, run.id, me.user.id),
    db
      .select()
      .from(policyResults)
      .where(eq(policyResults.runId, run.id))
      .orderBy(asc(policyResults.createdAt), asc(policyResults.id)),
    environmentWaitOf(db, me, run),
  ])
  return {
    run: toRun(run),
    steps: steps.map(toStep),
    events: events.slice(0, RUN_DETAIL_EVENTS_MAX).reverse().map(toEvent),
    eventsTruncated: events.length > RUN_DETAIL_EVENTS_MAX,
    evaluations: evaluations.map(toEvaluation),
    changes: changes ? toChanges(changes, can(access.actor, 'evidence.read')) : null,
    contexts: toContexts(contexts),
    feedback,
    policyResults: policies.map(toPolicyResult),
    environmentWait,
  }
}

/** The story and task the run works on, which must belong to the project. */
async function findWork(db: Db, access: ProjectAccess, { storyNumber, taskNumber }: StartRunInput) {
  if (storyNumber === undefined) return { story: null, taskId: null }
  const story = await findStory(db, access, String(storyNumber))
  if (taskNumber === undefined) return { story, taskId: null }
  const number = numberFrom(String(taskNumber))
  const [task] = number
    ? await db
        .select({ id: storyTasks.id })
        .from(storyTasks)
        .where(and(eq(storyTasks.storyId, story.id), eq(storyTasks.number, number)))
    : []
  if (!task) throw notFound('There is no such task.')
  return { story, taskId: task.id }
}

export async function startRun(deps: RunDeps, caller: Caller, key: string, input: StartRunInput): Promise<Run> {
  const { db } = deps
  const access = await loadProjectAccess(db, caller.me, key)
  const { story, taskId } = await findWork(db, access, input)
  // A run without a story is the caller's own.
  assertCan(access.actor, 'run.start', { ownerId: story ? story.assigneeId : caller.me.user.id })
  const [workflow] = await db
    .select({ id: workflows.id })
    .from(workflows)
    .where(
      and(
        eq(workflows.id, input.workflowId),
        or(eq(workflows.projectId, access.project.id), isNull(workflows.projectId)),
      ),
    )
  if (!workflow) throw notFound('There is no such workflow.')
  const orchestrator = required(deps)

  const { workflowId, harness, storyNumber, taskNumber, prompt, model, clientId } = input
  const runId = await orchestrator.startRun(caller.me.user.id, {
    projectId: access.project.id,
    storyId: story?.id ?? null,
    taskId,
    workflowId,
    harness,
    prompt: prompt ?? null,
    model: model ?? null,
    clientId: clientId ?? null,
  })
  // The prompt stays out: the audit log can never be edited, and people type anything into it.
  const after = { workflowId, harness, storyNumber: storyNumber ?? null, taskNumber: taskNumber ?? null }
  return accepted(deps, caller, access, runId, 'started', 'run.started', after)
}

/** Starts the run of a try. Whoever calls this has checked that the caller may, and that the workflow is there. */
export async function startTryRun(
  deps: RunDeps,
  caller: Caller,
  access: ProjectAccess,
  {
    benchmarkId,
    ...input
  }: Required<Pick<StartRunInput, 'workflowId' | 'harness' | 'prompt' | 'clientId'>> & {
    model: string | null
    benchmarkId: string
  },
): Promise<Run> {
  const runId = await required(deps).startRun(caller.me.user.id, {
    projectId: access.project.id,
    storyId: null,
    taskId: null,
    purpose: 'benchmark',
    ...input,
  })
  const after = { workflowId: input.workflowId, harness: input.harness, benchmarkId }
  return accepted(deps, caller, access, runId, 'started', 'run.started', after)
}

/** Starts a new run from a step of an earlier one. Whoever may start a run on the story may do it. */
export async function retryRun(
  deps: RunDeps,
  caller: Caller,
  key: string,
  runId: string,
  input: z.output<typeof RetryRunInputSchema>,
): Promise<Run> {
  const { db } = deps
  const access = await loadProjectAccess(db, caller.me, key)
  const parent = await findRun(db, access, runId)
  assertCan(access.actor, 'run.start', { ownerId: await ownerOf(db, parent) })
  if (parent.purpose === 'benchmark') {
    const why = 'This run is a try of a benchmark. Each try starts from the same files.'
    throw new HttpError(409, 'benchmark_run', why)
  }
  const { fromStepId, instruction, harness, model, workflow, clientId } = input
  const newId = await required(deps).retryRun(caller.me.user.id, parent.id, {
    stepId: fromStepId,
    instruction: instruction ?? null,
    harness: harness ?? null,
    model: model ?? null,
    workflow,
    clientId: clientId ?? null,
  })
  // The instruction stays out, like the prompt of a run.
  const after = { parentRunId: parent.id, fromStepId, workflow, harness: harness ?? null }
  return accepted(deps, caller, access, newId, 'started', 'run.retried', after)
}

/** Whose work a run is: that of the assignee of the story, or without a story of the person who started it. */
export async function ownerOf(
  db: Db,
  { storyId, userId }: Pick<typeof runs.$inferSelect, 'storyId' | 'userId'>,
): Promise<string | null> {
  if (storyId === null) return userId
  const [story] = await db.select({ assigneeId: stories.assigneeId }).from(stories).where(eq(stories.id, storyId))
  return story?.assigneeId ?? null
}

export async function claimRun(
  deps: RunDeps,
  caller: Caller,
  key: string,
  runId: string,
  input: ClaimRunInput,
): Promise<Run> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  const run = await findRun(deps.db, access, runId)
  // A run opens in the VS Code of the person who started it, if they may still start runs.
  if (run.userId !== caller.me.user.id) throw forbidden('This run was started by someone else.')
  assertCan(access.actor, 'run.start', { ownerId: run.userId })
  if (run.fromStepId !== null && !input.restored) {
    throw new HttpError(
      409,
      'not_restored',
      'This run starts at a step of an earlier one. Its files have to be restored first. Open it from the recording.',
    )
  }
  await required(deps).runAction(caller.me.user.id, run.id, 'claim', { clientId: input.clientId })
  return accepted(deps, caller, access, run.id, 'claimed', 'run.claimed', { clientId: input.clientId })
}

export async function cancelRun(
  deps: RunDeps,
  caller: Caller,
  key: string,
  runId: string,
  input: CancelRunInput,
): Promise<Run> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  const run = await findRun(deps.db, access, runId)
  assertCan(access.actor, 'run.cancel', { ownerId: run.userId })
  await required(deps).runAction(caller.me.user.id, run.id, 'cancel', { reason: input.reason ?? null })
  return accepted(deps, caller, access, run.id, 'cancelled', 'run.cancelled', {})
}

export async function approveRun(
  deps: RunDeps,
  caller: Caller,
  key: string,
  runId: string,
  { stepId, kind, approved, comment }: ApproveRunInput,
): Promise<Run> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  const run = await findRun(deps.db, access, runId)
  const { data: asked } = PendingApprovalSchema.safeParse(run.pendingApproval)
  if (asked?.kind === 'policy' && asked.answeredBy === 'starter' && run.userId === caller.me.user.id) {
    // Only their own rules ask. They set them, so they may answer.
    assertCan(access.actor, 'policy.personal', { ownerId: run.userId })
  } else assertCan(access.actor, 'run.approve')
  // The orchestrator refuses it when the run waits for something else by then, which this person may not decide.
  const body = { stepId, kind: kind ?? asked?.kind, approved, comment: comment ?? null }
  await required(deps).runAction(caller.me.user.id, run.id, 'approval', body)
  const action = approved ? 'approved' : 'rejected'
  return accepted(deps, caller, access, run.id, action, `run.${action}`, { stepId, kind: body.kind }, stepId)
}

/** A run whose steps the caller takes: one of their own, if they may still start runs. */
export async function ownRun(db: Db, me: Me, key: string, runId: string) {
  const access = await loadProjectAccess(db, me, key)
  const run = await findRun(db, access, runId)
  if (run.userId !== me.user.id) throw forbidden('This run was started by someone else.')
  assertCan(access.actor, 'run.start', { ownerId: run.userId })
  return { access, run }
}

// The steps of a run change nothing here: the orchestrator records and reports what comes of them.

export async function nextAssignment(
  deps: RunDeps,
  caller: Caller,
  key: string,
  runId: string,
  input: NextAssignmentInput,
): Promise<NextAssignment> {
  const { access, run } = await ownRun(deps.db, caller.me, key, runId)
  const next = await required(deps).nextAssignment(caller.me.user.id, run.id, input)
  return withContext(deps.db, access.project, next)
}

export async function submitAssignment(
  deps: RunDeps,
  caller: Caller,
  key: string,
  runId: string,
  assignmentId: string,
  input: SubmitAssignmentInput,
): Promise<void> {
  const { run } = await ownRun(deps.db, caller.me, key, runId)
  // Anything but a uuid would make the orchestrator refuse the request as a whole.
  if (!RunSchema.shape.id.safeParse(assignmentId).success) throw notFound('There is no such assignment.')
  await required(deps).submitAssignment(caller.me.user.id, run.id, assignmentId, input)
}

export function required({ orchestrator }: RunDeps): OrchestratorClient {
  if (!orchestrator) throw orchestratorUnavailable()
  return orchestrator
}

/** After the orchestrator made a change: records it, announces it and returns the run as it is now. */
async function accepted(
  { db, bus }: RunDeps,
  caller: Caller,
  access: ProjectAccess,
  runId: string,
  action: string,
  auditAction: string,
  after: Record<string, unknown>,
  stepId?: string,
): Promise<Run> {
  const target = { action: auditAction, targetType: 'run', targetId: runId }
  await recordAudit(db, auditEntry(caller, access.project, { ...target, before: null, after }))
  const actorId = caller.me.user.id
  announceRun(bus, access.project, runId, action, actorId)
  if (stepId) announceRun(bus, access.project, runId, action, actorId, stepId)
  return toRun(await findRun(db, access, runId))
}
