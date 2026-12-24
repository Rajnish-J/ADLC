// Stories: create, edit and move them, on their own or across the board. Every change runs with its project locked and
// checks permissions itself.
import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  actorFor,
  can,
  canTransitionStory,
  findTransition,
  type AssignStoryInput,
  type CreateStoryInputSchema,
  type Me,
  type MoveStoryInput,
  type Story,
  type StoryActivityKind,
  type StoryDetails,
  type StoryList,
  type StoryStatus,
  type TransitionStoryInput,
  type UpdateStoryInputSchema,
} from '@adlc/contracts'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projectMembers, projects, stories, storyActivity } from '../db/schema.js'
import { forbidden, HttpError } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { auditEntry, lockProject, type Caller, type Transaction } from '../projects/service.js'
import { announceStory, findStory, lockStory, memberRole, staleVersion, type StoryAccess } from './common.js'
import { linksOf, toStories, type StoryRow } from './present.js'
import { bottomRank, placeRank, type Placement } from './rank.js'

/** The inputs after their contracts have filled in the defaults. */
type NewStory = ReturnType<typeof CreateStoryInputSchema.parse>
type StoryChange = ReturnType<typeof UpdateStoryInputSchema.parse>

export async function addActivity(
  tx: Transaction,
  { me }: Caller,
  storyId: string,
  kind: StoryActivityKind,
  data: Record<string, unknown> = {},
): Promise<void> {
  await tx.insert(storyActivity).values({ storyId, kind, actorId: me.user.id, data })
}

/** Writes the audit entry of a change of a story. */
async function audit(
  tx: Transaction,
  caller: Caller,
  { project, story }: StoryAccess,
  action: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
): Promise<void> {
  const target = { action, targetType: 'story', targetId: story.id }
  await recordAudit(tx, auditEntry(caller, project, { ...target, before, after }))
}

const present = async (db: Db, story: StoryRow, projectKey: string): Promise<Story> =>
  (await toStories(db, [{ story, projectKey }]))[0]!

export async function listStories(db: Db, me: Me, key: string): Promise<StoryList> {
  const { project } = await loadProjectAccess(db, me, key)
  const rows = await db
    .select()
    .from(stories)
    .where(eq(stories.projectId, project.id))
    .orderBy(asc(stories.rank), asc(stories.number))
  return {
    stories: await toStories(
      db,
      rows.map((story) => ({ story, projectKey: project.key })),
    ),
  }
}

export async function getStory(db: Db, me: Me, key: string, number: string): Promise<StoryDetails> {
  const access = await loadProjectAccess(db, me, key)
  const story = await findStory(db, access, number)
  return { story: await present(db, story, access.project.key), links: await linksOf(db, [story.id]) }
}

/** The stories assigned to the caller, in every active project they may see. */
export async function listMyStories(db: Db, me: Me): Promise<StoryList> {
  const rows = await db
    .select({ story: stories, projectKey: projects.key, role: projectMembers.role })
    .from(stories)
    .innerJoin(projects, eq(projects.id, stories.projectId))
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, me.user.id)))
    .where(and(eq(stories.assigneeId, me.user.id), eq(projects.orgId, me.organization.id), isNull(projects.archivedAt)))
    .orderBy(asc(projects.key), asc(stories.rank), asc(stories.number))
  return {
    stories: await toStories(
      db,
      rows.filter(({ role }) => can(actorFor(me.user, role), 'project.view')),
    ),
  }
}

export async function createStory(
  db: Db,
  caller: Caller,
  key: string,
  input: NewStory,
  bus?: EventBus,
): Promise<Story> {
  const created = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'project.view')
    assertCan(access.actor, 'story.create')
    const { project } = access
    const [counter] = await tx
      .update(projects)
      .set({ nextStoryNumber: sql`${projects.nextStoryNumber} + 1` })
      .where(eq(projects.id, project.id))
      .returning({ next: projects.nextStoryNumber })
    const [story] = await tx
      .insert(stories)
      .values({
        projectId: project.id,
        number: counter!.next - 1,
        title: input.title,
        description: input.description,
        acceptanceCriteria: input.acceptanceCriteria.map((text) => ({ id: randomUUID(), text, met: false })),
        status: input.status,
        priority: input.priority,
        labels: input.labels,
        dueDate: input.dueDate,
        rank: await bottomRank(tx, project.id),
        createdById: caller.me.user.id,
      })
      .returning()
    const found = { ...access, story: story! }
    const { number, title, status, priority } = story!
    await audit(tx, caller, found, 'story.created', null, { number, title, status, priority })
    await addActivity(tx, caller, story!.id, 'created')
    return found
  })
  announceStory(bus, caller, created, 'created')
  return present(db, created.story, created.project.key)
}

/** What a change did: the story as it is now, and the name of the event. Null when nothing changed. */
type Outcome = { story: StoryRow; action: string } | null

/** Runs a change of one story with its project locked, tells open clients, and answers with the story. */
async function changeStory(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  bus: EventBus | undefined,
  work: (tx: Transaction, access: StoryAccess) => Promise<Outcome>,
): Promise<Story> {
  const { access, outcome } = await db.transaction(async (tx) => {
    const access = await lockStory(tx, caller.me, key, number)
    return { access, outcome: await work(tx, access) }
  })
  if (outcome) announceStory(bus, caller, access, outcome.action)
  return present(db, outcome?.story ?? access.story, access.project.key)
}

/** Saves new values of a story, and counts the change unless only its place in a column moved. */
async function save(tx: Transaction, story: StoryRow, values: Partial<typeof stories.$inferInsert>): Promise<StoryRow> {
  const [saved] = await tx
    .update(stories)
    .set({ ...values, version: sql`${stories.version} + 1`, updatedAt: sql`now()` })
    .where(eq(stories.id, story.id))
    .returning()
  return saved!
}

const criteriaTexts = (criteria: StoryRow['acceptanceCriteria']) => criteria.map(({ id, text }) => [id, text])

/** Someone who may not assign stories works on one, but does not redefine it. */
function assertMayRedefine({ actor, story }: StoryAccess, input: StoryChange): void {
  if (can(actor, 'story.assign')) return
  const redefines =
    (input.title !== undefined && input.title !== story.title) ||
    (input.priority !== undefined && input.priority !== story.priority) ||
    (input.dueDate !== undefined && input.dueDate !== story.dueDate) ||
    (input.acceptanceCriteria !== undefined &&
      !isDeepStrictEqual(criteriaTexts(input.acceptanceCriteria), criteriaTexts(story.acceptanceCriteria)))
  if (redefines) {
    throw forbidden('Only a lead or owner can change the title, priority, due date or acceptance criteria.')
  }
}

const invalid = (message: string) => new HttpError(400, 'invalid_request', message)

const EDITABLE = [
  'title',
  'description',
  'acceptanceCriteria',
  'priority',
  'labels',
  'isBlocked',
  'blockedReason',
  'dueDate',
] as const
/** Free text stays out of the audit log, which is kept for good. Only the names of these fields go in. */
const UNLOGGED: readonly string[] = ['description', 'acceptanceCriteria', 'blockedReason']

export async function updateStory(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  input: StoryChange,
  bus?: EventBus,
): Promise<Story> {
  return changeStory(db, caller, key, number, bus, async (tx, access) => {
    const { story } = access
    assertCan(access.actor, 'story.edit', { ownerId: story.assigneeId })
    assertMayRedefine(access, input)
    if (input.version !== story.version) throw staleVersion()

    const ids = input.acceptanceCriteria?.map(({ id }) => id) ?? []
    if (new Set(ids).size !== ids.length) throw invalid('Each acceptance criterion needs its own id.')
    const isBlocked = input.isBlocked ?? story.isBlocked
    if (!isBlocked && input.blockedReason) throw invalid('Only a blocked story has a reason.')
    const next = { ...input, ...(input.isBlocked === false ? { blockedReason: null } : {}) }

    const fields = EDITABLE.filter(
      (field) => next[field] !== undefined && !isDeepStrictEqual(next[field], story[field]),
    )
    if (fields.length === 0) return null
    const saved = await save(tx, story, Object.fromEntries(fields.map((field) => [field, next[field]])))

    const logged = fields.filter((field) => !UNLOGGED.includes(field))
    const valuesOf = (row: StoryRow) => Object.fromEntries(logged.map((field) => [field, row[field]]))
    await audit(tx, caller, access, 'story.updated', valuesOf(story), { ...valuesOf(saved), fields })
    if (saved.isBlocked !== story.isBlocked) {
      const reason = saved.blockedReason
      await addActivity(tx, caller, story.id, saved.isBlocked ? 'blocked' : 'unblocked', reason ? { reason } : {})
    }
    const others = fields.filter((field) => field !== 'isBlocked')
    if (others.length > 0) await addActivity(tx, caller, story.id, 'updated', { fields: others })
    return { story: saved, action: 'updated' }
  })
}

/** Moves a story to another status. Stopping work also frees it for someone else to pick up. */
async function transition(
  tx: Transaction,
  caller: Caller,
  access: StoryAccess,
  to: StoryStatus,
  rank?: number,
): Promise<Outcome> {
  const { story, actor } = access
  const move = findTransition(story.status, to)
  if (!move) throw new HttpError(409, 'illegal_transition', `A story cannot move from ${story.status} to ${to}.`)
  if (!canTransitionStory(actor, { ownerId: story.assigneeId }, move)) throw forbidden()

  const releases = story.status === 'in_progress' && to === 'ready' && story.assigneeId !== null
  const saved = await save(tx, story, {
    status: to,
    ...(releases ? { assigneeId: null } : {}),
    ...(rank === undefined ? {} : { rank }),
  })
  const before = { status: story.status, assigneeId: story.assigneeId }
  await audit(tx, caller, access, 'story.status_changed', before, { status: to, assigneeId: saved.assigneeId })
  await addActivity(tx, caller, story.id, 'status_changed', { from: story.status, to })
  if (releases) await addActivity(tx, caller, story.id, 'unassigned', { assigneeId: story.assigneeId })
  return { story: saved, action: 'transitioned' }
}

/** The caller takes a ready, unassigned story and starts it. The first one wins. */
async function pickUp(tx: Transaction, caller: Caller, access: StoryAccess, rank?: number): Promise<Outcome> {
  const { story, actor } = access
  assertCan(actor, 'story.pickup')
  if (story.status !== 'ready' || story.assigneeId !== null) {
    throw new HttpError(409, 'not_available', 'This story is not ready to pick up. Someone may have taken it.')
  }
  const assigneeId = caller.me.user.id
  const saved = await save(tx, story, {
    assigneeId,
    status: 'in_progress',
    ...(rank === undefined ? {} : { rank }),
  })
  const before = { status: story.status, assigneeId: null }
  await audit(tx, caller, access, 'story.picked_up', before, { status: saved.status, assigneeId })
  await addActivity(tx, caller, story.id, 'assigned', { assigneeId })
  await addActivity(tx, caller, story.id, 'status_changed', { from: story.status, to: saved.status })
  return { story: saved, action: 'picked_up' }
}

export async function transitionStory(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  { version, to }: TransitionStoryInput,
  bus?: EventBus,
): Promise<Story> {
  return changeStory(db, caller, key, number, bus, async (tx, access) => {
    if (version !== access.story.version) throw staleVersion()
    return transition(tx, caller, access, to)
  })
}

export async function pickUpStory(db: Db, caller: Caller, key: string, number: string, bus?: EventBus): Promise<Story> {
  return changeStory(db, caller, key, number, bus, (tx, access) => pickUp(tx, caller, access))
}

export async function assignStory(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  { version, assigneeId }: AssignStoryInput,
  bus?: EventBus,
): Promise<Story> {
  return changeStory(db, caller, key, number, bus, async (tx, access) => {
    const { story, project } = access
    assertCan(access.actor, 'story.assign')
    if (version !== story.version) throw staleVersion()
    if (assigneeId) {
      const role = await memberRole(tx, project.id, assigneeId)
      if (!role || role === 'viewer') {
        throw invalid('Assign a member of the project who is a developer, lead or owner.')
      }
    }

    let { status } = story
    if (assigneeId && status === 'ready') status = 'in_progress'
    if (!assigneeId && status === 'in_progress') status = 'ready'
    if (assigneeId === story.assigneeId && status === story.status) return null

    const saved = await save(tx, story, { assigneeId, status })
    const action = assigneeId ? 'assigned' : 'unassigned'
    const before = { status: story.status, assigneeId: story.assigneeId }
    await audit(tx, caller, access, `story.${action}`, before, { status, assigneeId })
    if (assigneeId !== story.assigneeId) {
      await addActivity(tx, caller, story.id, action, { assigneeId: assigneeId ?? story.assigneeId })
    }
    if (status !== story.status) {
      await addActivity(tx, caller, story.id, 'status_changed', { from: story.status, to: status })
    }
    return { story: saved, action }
  })
}

const boardChanged = () =>
  new HttpError(409, 'board_changed', 'The board changed since you loaded it. Reload and try again.')

/** Moves a story within its column. Its version stays, so that nobody's open edit of it is refused. */
async function reorder(tx: Transaction, caller: Caller, access: StoryAccess, place: Placement): Promise<Outcome> {
  const { story, project } = access
  assertCan(access.actor, 'story.edit', { ownerId: story.assigneeId })
  const rank = await placeRank(tx, project.id, story.status, story.id, place)
  if (rank === null) throw boardChanged()
  const [saved] = await tx.update(stories).set({ rank }).where(eq(stories.id, story.id)).returning()
  await audit(tx, caller, access, 'story.reordered', { rank: story.rank }, { rank })
  await addActivity(tx, caller, story.id, 'updated', { fields: ['rank'] })
  return { story: saved!, action: 'reordered' }
}

/**
 * A card dropped on the board, under the same rules as the buttons: another column is a transition, or a pick-up of a
 * ready story that nobody has, and the same column is a new place in it.
 */
export async function moveStory(
  db: Db,
  caller: Caller,
  key: string,
  number: string,
  { to, afterId, beforeId }: MoveStoryInput,
  bus?: EventBus,
): Promise<Story> {
  return changeStory(db, caller, key, number, bus, async (tx, access) => {
    const { story, project } = access
    const placed = afterId !== undefined || beforeId !== undefined
    if (to === story.status) {
      if (!placed) throw invalid('Say where in the column the story goes: afterId or beforeId.')
      return reorder(tx, caller, access, { afterId, beforeId })
    }
    // Without a card to go by, or when that card has left the column, the story keeps its rank.
    const rank = placed ? await placeRank(tx, project.id, to, story.id, { afterId, beforeId }) : null
    const isPickUp = story.status === 'ready' && to === 'in_progress' && story.assigneeId === null
    return isPickUp
      ? pickUp(tx, caller, access, rank ?? undefined)
      : transition(tx, caller, access, to, rank ?? undefined)
  })
}
