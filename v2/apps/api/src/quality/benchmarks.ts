// Benchmarks: the same tasks with several setups, one try after the other. The platform keeps the queue, and a window of
// VS Code works on it (ADR 0013). So a benchmark goes on where it was, whatever happened to the window.
import {
  allowedHarnessesOf,
  evidenceSettingsOf,
  type Benchmark,
  type BenchmarkChange,
  type BenchmarkDetail,
  type BenchmarkList,
  type BenchmarkSetup,
  type BenchmarkTry,
  type CreateBenchmarkInputSchema,
  type FinishBenchmarkTryInput,
  type Me,
  type StartedBenchmarkTry,
} from '@adlc/contracts'
import { randomUUID } from 'node:crypto'
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, or, sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { AiClient } from '../ai/client.js'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import {
  benchmarks,
  benchmarkSetups,
  benchmarkTasks,
  benchmarkTries,
  policyResults,
  runs,
  stepAssignments,
} from '../db/schema.js'
import { forbidden, HttpError, notFound } from '../errors.js'
import { auditEntry, lockProject, type Caller, type Transaction } from '../projects/service.js'
import { ENDED } from '../recordings/facts.js'
import { cancelRun, startTryRun, type RunDeps } from '../runs/service.js'
import { contentOf } from './benchmarkTasks.js'
import { resultsOf } from './compare.js'
import { askJudge } from './judge.js'
import { outcomeOf } from './outcome.js'
import { agentsHash, harnessesOf, usesHarness, workflowsWith } from './setups.js'

export interface BenchmarkDeps extends RunDeps {
  ai: AiClient | null
}
type Row = typeof benchmarks.$inferSelect
type TryRow = typeof benchmarkTries.$inferSelect
type SetupRow = typeof benchmarkSetups.$inferSelect
type Reader = Pick<Db, 'select'>

const LISTED = 200
/** How long a try can be without a run while the run is asked for. */
const STARTING_MS = 2 * 60_000

const iso = (date: Date | null) => date?.toISOString() ?? null

const toBenchmark = (row: Row): Benchmark => ({
  id: row.id,
  name: row.name,
  status: row.status,
  tries: row.tries,
  withJudge: row.withJudge,
  tasks: row.tasks,
  createdAt: row.createdAt.toISOString(),
  startedAt: iso(row.startedAt),
  finishedAt: iso(row.finishedAt),
})

const toSetup = ({ id, label, harness, workflowId, workflowName, workflowVersion, agentsHash, model }: SetupRow) =>
  ({ id, label, harness, workflowId, workflowName, workflowVersion, agentsHash, model }) satisfies BenchmarkSetup

const toTry = ({ benchmarkId, seq, ...row }: TryRow): BenchmarkTry => {
  void benchmarkId
  void seq
  return { ...row, startedAt: iso(row.startedAt), finishedAt: iso(row.finishedAt) }
}

function announce({ bus }: BenchmarkDeps, { project }: ProjectAccess, benchmarkId: string, action: string, me: Me) {
  const event = {
    type: 'benchmark.changed',
    projectKey: project.key,
    benchmarkId,
    action,
    actorId: me.user.id,
  } as const
  bus.publish({ orgId: project.orgId, projectId: project.id, event })
}

// Reading

export async function listBenchmarks(db: Db, me: Me, key: string): Promise<BenchmarkList> {
  const { actor, project } = await loadProjectAccess(db, me, key)
  assertCan(actor, 'quality.view')
  const rows = await db
    .select()
    .from(benchmarks)
    .where(eq(benchmarks.projectId, project.id))
    .orderBy(desc(benchmarks.createdAt), desc(benchmarks.id))
    .limit(LISTED)
  if (rows.length === 0) return { benchmarks: [] }
  const ids = rows.map(({ id }) => id)
  const [setups, counts] = await Promise.all([
    db
      .select({ benchmarkId: benchmarkSetups.benchmarkId, label: benchmarkSetups.label })
      .from(benchmarkSetups)
      .where(inArray(benchmarkSetups.benchmarkId, ids))
      .orderBy(asc(benchmarkSetups.seq)),
    db
      .select({
        benchmarkId: benchmarkTries.benchmarkId,
        all: sql<number>`count(*)::int`,
        done: sql<number>`(count(*) filter (where ${benchmarkTries.status} not in ('waiting', 'running')))::int`,
      })
      .from(benchmarkTries)
      .where(inArray(benchmarkTries.benchmarkId, ids))
      .groupBy(benchmarkTries.benchmarkId),
  ])
  return {
    benchmarks: rows.map((row) => {
      const { tasks, ...benchmark } = toBenchmark(row)
      const count = counts.find(({ benchmarkId }) => benchmarkId === row.id)
      return {
        ...benchmark,
        taskCount: tasks.length,
        setups: setups.filter(({ benchmarkId }) => benchmarkId === row.id).map(({ label }) => label),
        tryCount: count?.all ?? 0,
        doneCount: count?.done ?? 0,
      }
    }),
  }
}

async function findBenchmark(db: Reader, projectId: string, id: string): Promise<Row> {
  const [row] = await db
    .select()
    .from(benchmarks)
    .where(and(eq(benchmarks.id, id), eq(benchmarks.projectId, projectId)))
  if (!row) throw notFound('There is no such benchmark.')
  return row
}

const setupsOf = (db: Reader, benchmarkId: string) =>
  db
    .select()
    .from(benchmarkSetups)
    .where(eq(benchmarkSetups.benchmarkId, benchmarkId))
    .orderBy(asc(benchmarkSetups.seq))

const triesOf = (db: Reader, benchmarkId: string) =>
  db.select().from(benchmarkTries).where(eq(benchmarkTries.benchmarkId, benchmarkId)).orderBy(asc(benchmarkTries.seq))

/** What is not the same any more as when the benchmark was made. */
async function changedSetups(
  db: Reader,
  projectId: string,
  setups: readonly SetupRow[],
): Promise<(BenchmarkChange & { setupId: string })[]> {
  const ids = setups.flatMap(({ workflowId }) => workflowId ?? [])
  const workflows = await workflowsWith(db, projectId, ids)
  const found: (BenchmarkChange & { setupId: string })[] = []
  for (const setup of setups) {
    const about = { id: setup.id, setupId: setup.id, name: setup.label }
    const workflow = setup.workflowId && workflows.get(setup.workflowId)
    if (!workflow) found.push({ kind: 'workflow_deleted', ...about })
    else if (workflow.version !== setup.workflowVersion) found.push({ kind: 'workflow_changed', ...about })
    else if ((await agentsHash(db, projectId, workflow.spec)) !== setup.agentsHash) {
      found.push({ kind: 'agents_changed', ...about })
    }
  }
  return found
}

async function changesSince(db: Db, row: Row, setups: readonly SetupRow[]): Promise<BenchmarkChange[]> {
  const ids = row.tasks.map(({ id }) => id)
  const now = await db
    .select({ id: benchmarkTasks.id, version: benchmarkTasks.version, archivedAt: benchmarkTasks.archivedAt })
    .from(benchmarkTasks)
    .where(inArray(benchmarkTasks.id, ids))
  const tasks = row.tasks.flatMap(({ id, version, title }): BenchmarkChange[] => {
    const task = now.find((one) => one.id === id)
    if (task && task.version !== version) return [{ kind: 'task_changed', id, name: title }]
    return !task || task.archivedAt ? [{ kind: 'task_archived', id, name: title }] : []
  })
  const others = await changedSetups(db, row.projectId, setups)
  return [...tasks, ...others.map(({ kind, id, name }) => ({ kind, id, name }))]
}

async function detailOf(db: Db, row: Row): Promise<BenchmarkDetail> {
  const [setups, rows] = await Promise.all([setupsOf(db, row.id), triesOf(db, row.id)])
  const tries = rows.map(toTry)
  return {
    benchmark: toBenchmark(row),
    setups: setups.map(toSetup),
    tries,
    results: resultsOf(
      row.tasks.map(({ id }) => id),
      setups.map(({ id }) => id),
      tries,
    ),
    changes: await changesSince(db, row, setups),
  }
}

export async function getBenchmark(db: Db, me: Me, key: string, id: string): Promise<BenchmarkDetail> {
  const { actor, project } = await loadProjectAccess(db, me, key)
  assertCan(actor, 'quality.view')
  return detailOf(db, await findBenchmark(db, project.id, id))
}

// Making one

/**
 * The order of the tries. Each task is tried once with each setup before anything is tried again, and the setup that goes
 * first changes. So what changes with time, such as a slow provider, does not hit one setup alone.
 */
export function orderOf(taskIds: readonly string[], setupIds: readonly string[], tries: number) {
  const order: { taskId: string; setupId: string; number: number }[] = []
  for (let number = 1; number <= tries; number++) {
    for (const [at, taskId] of taskIds.entries()) {
      for (const [place] of setupIds.entries()) {
        const setupId = setupIds[(place + at + number - 1) % setupIds.length]!
        order.push({ taskId, setupId, number })
      }
    }
  }
  return order.map((one, seq) => ({ ...one, seq }))
}

export async function createBenchmark(
  deps: BenchmarkDeps,
  caller: Caller,
  key: string,
  { name, taskIds, setups: wanted, tries, withJudge }: z.output<typeof CreateBenchmarkInputSchema>,
): Promise<BenchmarkDetail> {
  const { db } = deps
  const { row, access } = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'benchmark.manage')
    const { project } = access
    const found = await tx
      .select()
      .from(benchmarkTasks)
      .where(
        and(
          eq(benchmarkTasks.projectId, project.id),
          inArray(benchmarkTasks.id, taskIds),
          isNull(benchmarkTasks.archivedAt),
        ),
      )
    const tasks = taskIds.map((id) => found.find((task) => task.id === id))
    if (tasks.includes(undefined)) throw notFound('There is no such task, or it is not offered any more.')

    const workflows = await workflowsWith(
      tx,
      project.id,
      wanted.map(({ workflowId }) => workflowId),
    )
    const allowed = allowedHarnessesOf(project.settings)
    const setups = []
    for (const [seq, { label, harness, workflowId, model = null }] of wanted.entries()) {
      const workflow = workflows.get(workflowId)
      if (!workflow) throw notFound('There is no such workflow.')
      const { spec, name: workflowName, version: workflowVersion } = workflow
      if (!usesHarness(spec, harness)) {
        const why = `The workflow "${workflowName}" names a coding agent for each step, so it would never use "${harness}".`
        throw new HttpError(409, 'harness_unused', why)
      }
      const refused = harnessesOf(spec, harness).filter((id) => allowed.length > 0 && !allowed.includes(id))
      if (refused.length > 0) {
        const why = `This project does not allow every coding agent of "${label}". Not allowed: ${refused.join(', ')}.`
        throw new HttpError(409, 'harness_not_allowed', why)
      }
      const hash = await agentsHash(tx, project.id, spec)
      setups.push({ seq, label, harness, workflowId, workflowName, workflowVersion, agentsHash: hash, model })
    }

    const values = {
      projectId: project.id,
      name,
      tries,
      withJudge,
      tasks: tasks.map((task) => ({ id: task!.id, version: task!.version, ...contentOf(task!) })),
      createdBy: caller.me.user.id,
    }
    const [row] = await tx.insert(benchmarks).values(values).returning()
    const benchmarkId = row!.id
    const added = await tx
      .insert(benchmarkSetups)
      .values(setups.map((setup) => ({ benchmarkId, ...setup })))
      .returning()
    const setupIds = added.sort((a, b) => a.seq - b.seq).map(({ id }) => id)
    const queue = orderOf(taskIds, setupIds, tries).map((one) => ({ benchmarkId, ...one }))
    await tx.insert(benchmarkTries).values(queue)
    await recordAudit(
      tx,
      auditEntry(caller, project, {
        action: 'benchmark.created',
        targetType: 'benchmark',
        targetId: benchmarkId,
        before: null,
        after: { name, taskIds, setups: wanted, tries, withJudge, runs: queue.length },
      }),
    )
    return { row: row!, access }
  })
  announce(deps, access, row.id, 'created', caller.me)
  return detailOf(db, row)
}

// Working on it. Each change locks the benchmark, so two windows cannot take the same try.

interface Locked {
  access: ProjectAccess
  row: Row
  tries: TryRow[]
}

async function lock(tx: Transaction, caller: Caller, key: string, id: string): Promise<Locked> {
  const access = await loadProjectAccess(tx, caller.me, key)
  assertCan(access.actor, 'benchmark.manage')
  const [row] = await tx
    .select()
    .from(benchmarks)
    .where(and(eq(benchmarks.id, id), eq(benchmarks.projectId, access.project.id)))
    .for('update')
  if (!row) throw notFound('There is no such benchmark.')
  return { access, row, tries: await triesOf(tx, id) }
}

const tryIn = (tries: readonly TryRow[], id: string): TryRow => {
  const found = tries.find((one) => one.id === id)
  if (!found) throw notFound('There is no such try.')
  return found
}

export async function setRunning(
  deps: BenchmarkDeps,
  caller: Caller,
  key: string,
  id: string,
  isRunning: boolean,
): Promise<BenchmarkDetail> {
  const { access, row } = await deps.db.transaction(async (tx) => {
    const { access, row } = await lock(tx, caller, key, id)
    if (row.status === 'finished') throw new HttpError(409, 'benchmark_finished', 'This benchmark is over.')
    const status = isRunning ? 'running' : 'stopped'
    if (row.status === status) return { access, row }
    const [now] = await tx
      .update(benchmarks)
      .set({ status, ...(isRunning ? { startedAt: row.startedAt ?? new Date() } : {}) })
      .where(eq(benchmarks.id, id))
      .returning()
    const target = { action: `benchmark.${isRunning ? 'started' : 'stopped'}`, targetType: 'benchmark', targetId: id }
    const change = { before: { status: row.status }, after: { status } }
    await recordAudit(tx, auditEntry(caller, access.project, { ...target, ...change }))
    return { access, row: now! }
  })
  announce(deps, access, id, isRunning ? 'started' : 'stopped', caller.me)
  return detailOf(deps.db, row)
}

const CHANGED: Partial<Record<BenchmarkChange['kind'], string>> = {
  workflow_changed: 'Its workflow was changed',
  workflow_deleted: 'Its workflow was deleted',
  agents_changed: 'The instructions of its agents were changed',
}

/** Tries that are done with something else cannot be compared with those before. */
async function assertSame(tx: Transaction, access: ProjectAccess, setups: Awaited<ReturnType<typeof setupsOf>>) {
  const [change] = await changedSetups(tx, access.project.id, setups)
  if (!change) return
  const why = `${CHANGED[change.kind]} since "${change.name}" was put into this benchmark, so its tries would not be alike any more.`
  throw new HttpError(409, 'setup_changed', `${why} Make a new benchmark.`)
}

/** Starts the run of a try for the window that asks. One try at a time. */
export async function startTry(
  deps: BenchmarkDeps,
  caller: Caller,
  key: string,
  id: string,
  tryId: string,
  clientId: string,
): Promise<StartedBenchmarkTry> {
  const { db } = deps
  const { access, row, setup, taskId } = await db.transaction(async (tx) => {
    const { access, row, tries } = await lock(tx, caller, key, id)
    if (row.status !== 'running') {
      throw new HttpError(409, 'benchmark_not_running', 'This benchmark is not running. Continue it first.')
    }
    const wanted = tryIn(tries, tryId)
    const now = new Date()
    // Its run was asked for, and nobody came back to say what became of it.
    const isLost = (one: TryRow) =>
      one.status === 'running' && one.runId === null && now.getTime() - one.startedAt!.getTime() > STARTING_MS
    const busy = tries.find((one) => one.status === 'running' && !(one.id === tryId && isLost(one)))
    if (busy) throw new HttpError(409, 'try_running', 'Another try of this benchmark is still at work.')
    if (wanted.status !== 'waiting' && !isLost(wanted)) {
      throw new HttpError(409, 'try_over', 'This try is over already.')
    }
    const setups = await setupsOf(tx, id)
    await assertSame(tx, access, setups)
    await tx
      .update(benchmarkTries)
      .set({ status: 'running', runId: null, startedAt: now, finishedAt: null, reason: null })
      .where(eq(benchmarkTries.id, tryId))
    await tx.update(benchmarks).set({ clientId, lastSeenAt: now }).where(eq(benchmarks.id, id))
    return { access, row, setup: setups.find((one) => one.id === wanted.setupId)!, taskId: wanted.taskId }
  })

  // Only while no run belongs to it: somebody can skip the try meanwhile.
  const stillStarting = and(
    eq(benchmarkTries.id, tryId),
    eq(benchmarkTries.status, 'running'),
    isNull(benchmarkTries.runId),
  )
  const task = row.tasks.find((one) => one.id === taskId)!
  let run
  try {
    run = await startTryRun(deps, caller, access, {
      benchmarkId: id,
      workflowId: setup.workflowId!,
      harness: setup.harness,
      model: setup.model,
      prompt: `${task.title}\n\n${task.text}`,
      clientId,
    })
  } catch (error) {
    await db.update(benchmarkTries).set({ status: 'waiting', startedAt: null }).where(stillStarting)
    throw error
  }
  const [started] = await db.update(benchmarkTries).set({ runId: run.id }).where(stillStarting).returning()
  if (!started) {
    await cancelRun(deps, caller, key, run.id, {}).catch(() => {})
    throw new HttpError(409, 'try_over', 'This try was skipped.')
  }
  announce(deps, access, id, 'try_started', caller.me)
  return { try: toTry(started), run }
}

/** How long the agents worked. The time until a person sent the first message is not in it. */
async function workingTime(db: Reader, runId: string, endedAt: Date | null): Promise<number | null> {
  const steps = await db
    .select({ from: stepAssignments.deliveredAt, to: stepAssignments.submittedAt })
    .from(stepAssignments)
    .where(and(eq(stepAssignments.runId, runId), isNotNull(stepAssignments.deliveredAt)))
  if (steps.length === 0) return null
  return steps.reduce((sum, { from, to }) => {
    const end = to ?? endedAt
    return end ? sum + Math.max(0, end.getTime() - from!.getTime()) : sum
  }, 0)
}

/** Whether a rule ended the run. In one that nobody attends, a rule that needs approval does that too. */
async function wasStoppedByRule(db: Reader, runId: string): Promise<boolean> {
  const [found] = await db
    .select({ id: policyResults.id })
    .from(policyResults)
    .where(
      and(
        eq(policyResults.runId, runId),
        eq(policyResults.how, 'detected'),
        sql`${policyResults.rule} ->> 'effect' in ('block', 'approval')`,
        or(
          eq(policyResults.outcome, 'found'),
          // A command that an agent does not tell about lets the run go on.
          and(eq(policyResults.outcome, 'not_checked'), ne(sql`${policyResults.rule} ->> 'kind'`, 'commands')),
        ),
      ),
    )
    .limit(1)
  return found !== undefined
}

/** Ends a try, and the benchmark with its last one. */
async function endTry(
  tx: Transaction,
  { row, tries }: Pick<Locked, 'row' | 'tries'>,
  tryId: string,
  values: Pick<TryRow, 'status' | 'reason'> & Partial<Pick<TryRow, 'workingMs'>>,
): Promise<Row> {
  const finishedAt = new Date()
  await tx
    .update(benchmarkTries)
    .set({ ...values, finishedAt })
    .where(eq(benchmarkTries.id, tryId))
  const isLast = !tries.some(({ id, status }) => id !== tryId && (status === 'waiting' || status === 'running'))
  const [now] = await tx
    .update(benchmarks)
    .set({ lastSeenAt: finishedAt, ...(isLast ? { status: 'finished' as const, finishedAt } : {}) })
    .where(eq(benchmarks.id, row.id))
    .returning()
  return now!
}

/** Says how a try went, once its run is over. Saying it again changes nothing. */
export async function finishTry(
  deps: BenchmarkDeps,
  caller: Caller,
  key: string,
  id: string,
  tryId: string,
  { checks, patch }: FinishBenchmarkTryInput,
): Promise<BenchmarkDetail> {
  const { db, ai } = deps
  const done = await db.transaction(async (tx) => {
    const locked = await lock(tx, caller, key, id)
    const { access, row, tries } = locked
    const mine = tryIn(tries, tryId)
    if (mine.status === 'waiting') throw new HttpError(409, 'try_waiting', 'This try did not start yet.')
    if (mine.status !== 'running') return { access, row, isNew: false, taskId: mine.taskId }
    const [run] = mine.runId ? await tx.select().from(runs).where(eq(runs.id, mine.runId)) : []
    if (!run) throw new HttpError(409, 'run_gone', 'The run of this try is not there. Skip the try.')
    if (run.userId !== caller.me.user.id) throw forbidden('This try was started by someone else.')
    const isStoppedByRule = await wasStoppedByRule(tx, run.id)
    const outcome = outcomeOf({ status: run.status, error: run.error, isStoppedByRule }, checks)
    const workingMs = await workingTime(tx, run.id, run.finishedAt)
    const now = await endTry(tx, locked, tryId, { ...outcome, workingMs })
    await recordAudit(
      tx,
      auditEntry(caller, access.project, {
        action: 'benchmark.try.finished',
        targetType: 'benchmark',
        targetId: id,
        before: null,
        after: { tryId, runId: run.id, status: outcome.status },
      }),
    )
    return { access, row: now, isNew: true, taskId: mine.taskId }
  })

  const { access, row, taskId } = done
  // The code goes to the AI provider for that, so only when the project allows it.
  if (done.isNew && row.withJudge && ai && patch && evidenceSettingsOf(access.project.settings).evidenceToAi) {
    const judge = await askJudge(
      ai,
      row.tasks.find((task) => task.id === taskId)!,
      patch,
    )
    if (judge) await db.update(benchmarkTries).set({ judge }).where(eq(benchmarkTries.id, tryId))
  }
  if (done.isNew) announce(deps, access, id, 'try_finished', caller.me)
  return detailOf(db, row)
}

/** Leaves a try out. A run that is at work on it is cancelled. */
export async function skipTry(
  deps: BenchmarkDeps,
  caller: Caller,
  key: string,
  id: string,
  tryId: string,
): Promise<BenchmarkDetail> {
  const { db } = deps
  const { access, row, runId } = await db.transaction(async (tx) => {
    const locked = await lock(tx, caller, key, id)
    const { access, tries } = locked
    const mine = tryIn(tries, tryId)
    if (mine.status !== 'waiting' && mine.status !== 'running') {
      throw new HttpError(409, 'try_over', 'This try is over already.')
    }
    const [run] = mine.runId ? await tx.select({ status: runs.status }).from(runs).where(eq(runs.id, mine.runId)) : []
    const row = await endTry(tx, locked, tryId, { status: 'skipped', reason: null })
    const target = { action: 'benchmark.try.skipped', targetType: 'benchmark', targetId: id }
    await recordAudit(tx, auditEntry(caller, access.project, { ...target, before: null, after: { tryId } }))
    return { access, row, runId: run && !ENDED.has(run.status) ? mine.runId : null }
  })
  // Its run counts for nothing any more. When it cannot be cancelled, it ends by itself without a window.
  if (runId) await cancelRun(deps, caller, key, runId, { reason: 'Its try was skipped.' }).catch(() => {})
  announce(deps, access, id, 'try_skipped', caller.me)
  return detailOf(db, row)
}

/**
 * Puts a try that does not count back into the queue. One that counts stays as it is: whoever could repeat those would
 * choose the result.
 */
export async function repeatTry(
  deps: BenchmarkDeps,
  caller: Caller,
  key: string,
  id: string,
  tryId: string,
): Promise<BenchmarkDetail> {
  const { access, row } = await deps.db.transaction(async (tx) => {
    const { access, row, tries } = await lock(tx, caller, key, id)
    const { status } = tryIn(tries, tryId)
    if (status !== 'broken' && status !== 'skipped') {
      throw new HttpError(409, 'try_counts', 'Only a try that is broken or skipped can be done again.')
    }
    await assertSame(tx, access, await setupsOf(tx, id))
    // With an id of its own, VS Code makes a new folder for it. The run of the old one stays where it is.
    const again = randomUUID()
    const empty = { runId: null, reason: null, judge: null, workingMs: null, startedAt: null, finishedAt: null }
    await tx
      .update(benchmarkTries)
      .set({ id: again, status: 'waiting', ...empty })
      .where(eq(benchmarkTries.id, tryId))
    const [now] =
      row.status === 'finished'
        ? await tx
            .update(benchmarks)
            .set({ status: 'stopped', finishedAt: null })
            .where(eq(benchmarks.id, id))
            .returning()
        : [row]
    const target = { action: 'benchmark.try.repeated', targetType: 'benchmark', targetId: id }
    const change = { before: { tryId, status }, after: { tryId: again, status: 'waiting' } }
    await recordAudit(tx, auditEntry(caller, access.project, { ...target, ...change }))
    return { access, row: now! }
  })
  announce(deps, access, id, 'try_repeated', caller.me)
  return detailOf(deps.db, row)
}
