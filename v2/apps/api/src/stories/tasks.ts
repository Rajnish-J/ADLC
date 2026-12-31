// The tasks of a story. Whoever may edit the story may add, change and delete them.
import { isDeepStrictEqual } from 'node:util'
import {
  actorFor,
  can,
  storyKey,
  type CreateTaskInputSchema,
  type Me,
  type MyTaskList,
  type StoryTask,
  type TaskList,
  type UpdateTaskInputSchema,
  type User,
} from '@adlc/contracts'
import { and, asc, eq, isNull, max, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projectMembers, projects, stories, storyTasks } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { auditEntry, type Caller, type Transaction } from '../projects/service.js'
import { announceStory, findStory, lockStory, memberRole, numberFrom, staleVersion } from './common.js'
import { usersById } from './present.js'
import { RANK_STEP } from './rank.js'
import { addActivity } from './service.js'

type NewTask = ReturnType<typeof CreateTaskInputSchema.parse>
type TaskChange = ReturnType<typeof UpdateTaskInputSchema.parse>
type TaskRow = typeof storyTasks.$inferSelect

async function toTasks(db: Pick<Db, 'select'>, rows: TaskRow[]): Promise<StoryTask[]> {
  const people = await usersById(
    db,
    rows.flatMap((row) => [row.assigneeId, row.createdById]),
  )
  const person = (id: string | null): User | null => (id ? (people.get(id) ?? null) : null)
  return rows.map((row) => ({
    id: row.id,
    storyId: row.storyId,
    number: row.number,
    title: row.title,
    description: row.description,
    status: row.status,
    assignee: person(row.assigneeId),
    issue: row.issue,
    rank: row.rank,
    version: row.version,
    createdBy: person(row.createdById),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  }))
}

export async function listTasks(db: Db, me: Me, key: string, number: string): Promise<TaskList> {
  const access = await loadProjectAccess(db, me, key)
  const story = await findStory(db, access, number)
  const rows = await db
    .select()
    .from(storyTasks)
    .where(eq(storyTasks.storyId, story.id))
    .orderBy(asc(storyTasks.rank), asc(storyTasks.number))
  return { tasks: await toTasks(db, rows) }
}

/** The tasks assigned to the caller, in every active project they may see. */
export async function listMyTasks(db: Db, me: Me): Promise<MyTaskList> {
  const rows = await db
    .select({
      task: storyTasks,
      number: stories.number,
      title: stories.title,
      projectKey: projects.key,
      role: projectMembers.role,
    })
    .from(storyTasks)
    .innerJoin(stories, eq(stories.id, storyTasks.storyId))
    .innerJoin(projects, eq(projects.id, stories.projectId))
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, me.user.id)))
    .where(
      and(eq(storyTasks.assigneeId, me.user.id), eq(projects.orgId, me.organization.id), isNull(projects.archivedAt)),
    )
    .orderBy(asc(projects.key), asc(stories.number), asc(storyTasks.rank), asc(storyTasks.number))
  const visible = rows.filter(({ role }) => can(actorFor(me.user, role), 'project.view'))
  const tasks = await toTasks(
    db,
    visible.map(({ task }) => task),
  )
  return {
    tasks: tasks.map((task, i) => {
      const { number, title, projectKey } = visible[i]!
      return { ...task, projectKey, storyKey: storyKey(projectKey, number), storyNumber: number, storyTitle: title }
    }),
  }
}

async function findTask(tx: Transaction, storyId: string, number: string): Promise<TaskRow> {
  const value = numberFrom(number)
  const [task] = value
    ? await tx
        .select()
        .from(storyTasks)
        .where(and(eq(storyTasks.storyId, storyId), eq(storyTasks.number, value)))
    : []
  if (!task) throw notFound('There is no such task.')
  return task
}

async function assertAssignable(tx: Transaction, projectId: string, assigneeId: string | null): Promise<void> {
  if (assigneeId && !(await memberRole(tx, projectId, assigneeId))) {
    throw new HttpError(400, 'invalid_request', 'Assign a member of the project.')
  }
}

export async function createTask(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  input: NewTask,
  bus?: EventBus,
): Promise<StoryTask> {
  const { access, task } = await db.transaction(async (tx) => {
    const access = await lockStory(tx, caller.me, key, number)
    const { project, story } = access
    assertCan(access.actor, 'story.edit', { ownerId: story.assigneeId })
    await assertAssignable(tx, project.id, input.assigneeId)
    const [counter] = await tx
      .update(stories)
      .set({ nextTaskNumber: sql`${stories.nextTaskNumber} + 1` })
      .where(eq(stories.id, story.id))
      .returning({ next: stories.nextTaskNumber })
    const [last] = await tx
      .select({ rank: max(storyTasks.rank) })
      .from(storyTasks)
      .where(eq(storyTasks.storyId, story.id))
    const [task] = await tx
      .insert(storyTasks)
      .values({
        ...input,
        storyId: story.id,
        number: counter!.next - 1,
        rank: (last?.rank ?? 0) + RANK_STEP,
        createdById: caller.me.user.id,
      })
      .returning()
    const after = { story: story.number, number: task!.number, title: task!.title, assigneeId: task!.assigneeId }
    const target = { action: 'task.created', targetType: 'task', targetId: task!.id }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before: null, after }))
    await addActivity(tx, caller, story.id, 'task_added', { number: task!.number, title: task!.title })
    return { access, task: task! }
  })
  announceStory(bus, caller, access, 'task.created')
  return (await toTasks(db, [task]))[0]!
}

const EDITABLE = ['title', 'description', 'status', 'assigneeId', 'issue', 'rank'] as const

export async function updateTask(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  taskNumber: string,
  input: TaskChange,
  bus?: EventBus,
): Promise<StoryTask> {
  const { access, task, changed } = await db.transaction(async (tx) => {
    const access = await lockStory(tx, caller.me, key, number)
    const { project, story } = access
    assertCan(access.actor, 'story.edit', { ownerId: story.assigneeId })
    const current = await findTask(tx, story.id, taskNumber)
    if (input.version !== current.version) throw staleVersion()

    const fields = EDITABLE.filter(
      (field) => input[field] !== undefined && !isDeepStrictEqual(input[field], current[field]),
    )
    if (fields.length === 0) return { access, task: current, changed: false }
    if (fields.includes('assigneeId')) await assertAssignable(tx, project.id, input.assigneeId!)
    const [task] = await tx
      .update(storyTasks)
      .set({
        ...Object.fromEntries(fields.map((field) => [field, input[field]])),
        version: current.version + 1,
        updatedAt: sql`now()`,
      })
      .where(eq(storyTasks.id, current.id))
      .returning()

    // Free text stays out of the audit log, which is kept for good.
    const logged = fields.filter((field) => field !== 'description')
    const valuesOf = (row: TaskRow) => Object.fromEntries(logged.map((field) => [field, row[field]]))
    const target = { action: 'task.updated', targetType: 'task', targetId: current.id }
    const values = { before: valuesOf(current), after: { ...valuesOf(task!), fields } }
    await recordAudit(tx, auditEntry(caller, project, { ...target, ...values }))
    await addActivity(tx, caller, story.id, 'task_updated', {
      number: current.number,
      fields,
      ...(fields.includes('status') ? { from: current.status, to: task!.status } : {}),
    })
    return { access, task: task!, changed: true }
  })
  if (changed) announceStory(bus, caller, access, 'task.updated')
  return (await toTasks(db, [task]))[0]!
}

export async function deleteTask(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  taskNumber: string,
  bus?: EventBus,
): Promise<void> {
  const access = await db.transaction(async (tx) => {
    const access = await lockStory(tx, caller.me, key, number)
    const { project, story } = access
    assertCan(access.actor, 'story.edit', { ownerId: story.assigneeId })
    const task = await findTask(tx, story.id, taskNumber)
    await tx.delete(storyTasks).where(eq(storyTasks.id, task.id))
    const before = { story: story.number, number: task.number, title: task.title }
    const target = { action: 'task.deleted', targetType: 'task', targetId: task.id }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before, after: null }))
    await addActivity(tx, caller, story.id, 'task_removed', { number: task.number, title: task.title })
    return access
  })
  announceStory(bus, caller, access, 'task.deleted')
}
