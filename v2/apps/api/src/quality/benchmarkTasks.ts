// The tasks of benchmarks. A task is saved only after its check: its tests fail at the start and pass with the solution
// (ADR 0013). The extension checks it, because only a computer with the repository can.
import type {
  AddBenchmarkTaskInput,
  BenchmarkTask,
  BenchmarkTaskList,
  Me,
  UpdateBenchmarkTaskInput,
} from '@adlc/contracts'
import { and, desc, eq, isNotNull } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { benchmarkTasks } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import { auditEntry, lockProject, type Caller, type Transaction } from '../projects/service.js'
import { staleVersion } from '../stories/common.js'

type Row = typeof benchmarkTasks.$inferSelect

/** More than a team can keep an eye on. */
const TASKS_MAX = 500

export const contentOf = ({ title, text, startCommit, solutionCommit, testFiles, prepare, commands }: Row) => ({
  title,
  text,
  startCommit,
  solutionCommit,
  testFiles,
  prepare,
  commands,
})

const toTask = (row: Row): BenchmarkTask => ({
  id: row.id,
  ...contentOf(row),
  version: row.version,
  checkedAt: row.checkedAt.toISOString(),
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
  archivedAt: row.archivedAt?.toISOString() ?? null,
})

export async function listTasks(db: Db, me: Me, key: string): Promise<BenchmarkTaskList> {
  const { actor, project } = await loadProjectAccess(db, me, key)
  assertCan(actor, 'quality.view')
  const rows = await db
    .select()
    .from(benchmarkTasks)
    .where(eq(benchmarkTasks.projectId, project.id))
    .orderBy(isNotNull(benchmarkTasks.archivedAt), desc(benchmarkTasks.createdAt), desc(benchmarkTasks.id))
  return { tasks: rows.map(toTask) }
}

/** For the audit log, which can never be edited. The text stays out, because people type anything into it. */
const facts = ({ title, startCommit, solutionCommit, version }: Row) => ({
  title,
  startCommit,
  solutionCommit,
  version,
})

const without = <Input extends { check: unknown }>({ check, ...content }: Input) => {
  void check
  return content
}

export async function addTask(
  db: Db,
  caller: Caller,
  key: string,
  input: AddBenchmarkTaskInput,
): Promise<BenchmarkTask> {
  return db.transaction(async (tx) => {
    const { project } = await lockProject(tx, caller.me, key, 'benchmark.manage')
    if ((await tx.$count(benchmarkTasks, eq(benchmarkTasks.projectId, project.id))) >= TASKS_MAX) {
      throw new HttpError(409, 'too_many_tasks', `A project can have ${TASKS_MAX} tasks.`)
    }
    const values = { projectId: project.id, ...without(input), checkedAt: new Date(), createdBy: caller.me.user.id }
    const [row] = await tx.insert(benchmarkTasks).values(values).returning()
    const target = { action: 'benchmark.task.added', targetType: 'benchmark_task', targetId: row!.id }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before: null, after: facts(row!) }))
    return toTask(row!)
  })
}

async function lockTask(tx: Transaction, projectId: string, taskId: string): Promise<Row> {
  const [row] = await tx
    .select()
    .from(benchmarkTasks)
    .where(and(eq(benchmarkTasks.id, taskId), eq(benchmarkTasks.projectId, projectId)))
    .for('update')
  if (!row) throw notFound('There is no such task.')
  return row
}

export async function updateTask(
  db: Db,
  caller: Caller,
  key: string,
  taskId: string,
  { version, ...input }: UpdateBenchmarkTaskInput,
): Promise<BenchmarkTask> {
  return db.transaction(async (tx) => {
    const { project } = await lockProject(tx, caller.me, key, 'benchmark.manage')
    const before = await lockTask(tx, project.id, taskId)
    if (before.version !== version) throw staleVersion()
    const now = new Date()
    const [row] = await tx
      .update(benchmarkTasks)
      .set({ ...without(input), version: version + 1, checkedAt: now, updatedAt: now })
      .where(eq(benchmarkTasks.id, taskId))
      .returning()
    const target = { action: 'benchmark.task.updated', targetType: 'benchmark_task', targetId: taskId }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before: facts(before), after: facts(row!) }))
    return toTask(row!)
  })
}

/** Benchmarks that use the task keep it as it was. */
export async function archiveTask(
  db: Db,
  caller: Caller,
  key: string,
  taskId: string,
  archived: boolean,
): Promise<BenchmarkTask> {
  return db.transaction(async (tx) => {
    const { project } = await lockProject(tx, caller.me, key, 'benchmark.manage')
    const before = await lockTask(tx, project.id, taskId)
    if ((before.archivedAt !== null) === archived) return toTask(before)
    const now = new Date()
    const [row] = await tx
      .update(benchmarkTasks)
      .set({ archivedAt: archived ? now : null, updatedAt: now })
      .where(eq(benchmarkTasks.id, taskId))
      .returning()
    const target = { action: 'benchmark.task.updated', targetType: 'benchmark_task', targetId: taskId }
    const change = { before: { archived: !archived }, after: { archived } }
    await recordAudit(tx, auditEntry(caller, project, { ...target, ...change }))
    return toTask(row!)
  })
}
