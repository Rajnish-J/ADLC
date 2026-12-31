// The memory of a project, read and written for a person. Every member reads it. A story item is written by whoever may
// write on the story (`memory.write`, so a developer only on their own), a project item by who curates (`memory.curate`).
import {
  RunSchema,
  type CreateMemoryInput,
  type DecideMemoryInput,
  type Me,
  type MemoryItem,
  type MemoryKind,
  type MemoryScope,
  type MemorySearch,
  type MemorySearchInput,
  type MemoryStatus,
  type UpdateMemoryInput,
  CreateMemoryInputSchema,
  UpdateMemoryInputSchema,
} from '@adlc/contracts'
import { and, desc, eq, inArray } from 'drizzle-orm'
import type { AiClient } from '../ai/client.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import { recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { memoryItems, runs, stories } from '../db/schema.js'
import { HttpError, notFound, parse } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { auditEntry, lockProject, type Caller, type Transaction } from '../projects/service.js'
import { embeddingHash, embeddingText, SEARCHABLE_STATUSES } from './embedding.js'
import { toMemoryItem } from './present.js'
import { searchMemory, type MemorySearchOptions } from './search.js'

const MAX_LISTED_ITEMS = 50

export interface MemoryFilter {
  scope?: MemoryScope | undefined
  storyId?: string | undefined
  kind?: MemoryKind | undefined
  /** Accepted and proposed items when left out. */
  status?: MemoryStatus | undefined
}

/** The newest items first, pinned ones before the others. */
export async function listProjectMemory(db: Db, me: Me, key: string, filter: MemoryFilter = {}): Promise<MemoryItem[]> {
  const { project } = await loadProjectAccess(db, me, key)
  const rows = await db
    .select()
    .from(memoryItems)
    .where(
      and(
        eq(memoryItems.projectId, project.id),
        filter.status ? eq(memoryItems.status, filter.status) : inArray(memoryItems.status, [...SEARCHABLE_STATUSES]),
        filter.kind ? eq(memoryItems.kind, filter.kind) : undefined,
        filter.scope ? eq(memoryItems.scope, filter.scope) : undefined,
        filter.storyId ? eq(memoryItems.storyId, filter.storyId) : undefined,
      ),
    )
    .orderBy(desc(memoryItems.pinned), desc(memoryItems.updatedAt), desc(memoryItems.id))
    .limit(MAX_LISTED_ITEMS)
  return rows.map(toMemoryItem)
}

export async function searchProjectMemory(
  db: Db,
  ai: AiClient | null,
  me: Me,
  key: string,
  input: MemorySearchInput,
  options?: MemorySearchOptions,
): Promise<MemorySearch> {
  const { project } = await loadProjectAccess(db, me, key)
  return searchMemory(db, ai, project.id, input, options)
}

// Writing.

export interface MemoryDeps {
  db: Db
  /** Without it, or without an embedding model, items are not embedded. */
  ai: AiClient | null
  bus?: EventBus | undefined
}

export interface EmbedOptions {
  embedTimeoutMs?: number
  /** Called when a saved item could not be embedded, for the log. */
  onEmbedFailure?: (error: unknown) => void
}

/** A write does not wait long for the provider: `memory:reindex` can embed the item later. */
const EMBED_TIMEOUT_MS = 5_000

type Row = typeof memoryItems.$inferSelect
type Story = Pick<typeof stories.$inferSelect, 'id' | 'number' | 'assigneeId'>

export async function createMemory(
  deps: MemoryDeps,
  caller: Caller,
  key: string,
  input: CreateMemoryInput,
  options?: EmbedOptions,
): Promise<MemoryItem> {
  const item = parse(CreateMemoryInputSchema, input)
  const { me } = caller
  const saved = await deps.db.transaction(async (tx) => {
    const access = await lockProject(tx, me, key, 'project.view')
    const story = item.storyId ? await findStoryById(tx, access, item.storyId) : null
    if (item.storyId && !story) throw notFound('There is no such story.')
    assertMayWrite(access, item.scope, story)
    if (item.runId) await assertRunOf(tx, access, item.runId, item.scope === 'story' ? story!.id : null)

    const [row] = await tx
      .insert(memoryItems)
      .values({
        ...item,
        projectId: access.project.id,
        source: item.runId ? 'run' : 'manual',
        createdById: me.user.id,
        // A project item is written by a curator, so it needs no further decision.
        ...(item.scope === 'project' ? { decidedById: me.user.id, decidedAt: new Date() } : {}),
      })
      .returning()
    await record(tx, caller, access, row!, 'memory.created', null, summary(row!))
    return { access, row: row!, storyNumber: story?.number ?? null }
  })
  announce(deps.bus, caller, saved, 'created')
  return toMemoryItem(await embed(deps, saved.row, options))
}

export interface Learned extends Pick<CreateMemoryInput, 'title' | 'fileRefs'> {
  content: string
  storyId: string | null
  runId: string
  /** What it was learned from. The first one names the item. An item for any of them means that it is known already. */
  sourceRefs: [string, ...string[]]
}

/**
 * Proposes what was learned from a solved failure, for a lead to accept. Whoever may close the debug session may do so.
 * Gives null when the same was proposed before, also when it was rejected then.
 */
export async function proposeLearned(
  deps: MemoryDeps,
  caller: Caller,
  access: ProjectAccess,
  { sourceRefs, storyId, runId, ...learned }: Learned,
  options?: EmbedOptions,
): Promise<MemoryItem | null> {
  const item = parse(CreateMemoryInputSchema, { ...learned, scope: 'project', kind: 'learning' })
  const saved = await deps.db.transaction(async (tx) => {
    const ofProject = and(eq(memoryItems.projectId, access.project.id), eq(memoryItems.source, 'debug'))
    const [known] = await tx
      .select({ id: memoryItems.id })
      .from(memoryItems)
      .where(and(ofProject, inArray(memoryItems.sourceRef, sourceRefs)))
      .limit(1)
    if (known) return null
    const [row] = await tx
      .insert(memoryItems)
      .values({
        ...item,
        projectId: access.project.id,
        storyId,
        runId,
        status: 'proposed',
        source: 'debug',
        sourceRef: sourceRefs[0],
        createdById: caller.me.user.id,
      })
      // Two people can solve it at the same moment.
      .onConflictDoNothing()
      .returning()
    if (!row) return null
    await record(tx, caller, access, row, 'memory.proposed', null, summary(row))
    return { access, row, storyNumber: null }
  })
  if (!saved) return null
  announce(deps.bus, caller, saved, 'proposed')
  return toMemoryItem(await embed(deps, saved.row, options))
}

export async function updateMemory(
  deps: MemoryDeps,
  caller: Caller,
  key: string,
  id: string,
  input: UpdateMemoryInput,
  options?: EmbedOptions,
): Promise<MemoryItem> {
  const changes = parse(UpdateMemoryInputSchema, input)
  const fields = Object.entries(changes)
    .filter(([, value]) => value !== undefined)
    .map(([name]) => name)
  if (fields.length === 0) throw new HttpError(400, 'invalid_request', 'Say what to change on the item.')

  const saved = await deps.db.transaction(async (tx) => {
    const { access, item, story } = await lockItem(tx, caller.me, key, id)
    if (item.status === 'archived') throw new HttpError(409, 'memory_archived', 'An archived item cannot be changed.')
    if (changes.pinned && item.scope !== 'project') {
      throw new HttpError(400, 'invalid_request', 'Only a project item can be pinned.')
    }
    const [row] = await tx.update(memoryItems).set(changes).where(eq(memoryItems.id, item.id)).returning()
    await record(tx, caller, access, row!, 'memory.updated', summary(item), { ...summary(row!), fields })
    return { access, row: row!, storyNumber: story?.number ?? null }
  })
  announce(deps.bus, caller, saved, 'updated')
  const textChanged = changes.title !== undefined || changes.content !== undefined
  return toMemoryItem(textChanged ? await embed(deps, saved.row, options) : saved.row)
}

/** Accepts or rejects a proposed item. That is up to those who curate, also when a developer may write the item. */
export async function decideMemory(
  deps: MemoryDeps,
  caller: Caller,
  key: string,
  id: string,
  { accepted, comment }: DecideMemoryInput,
): Promise<MemoryItem> {
  const status = accepted ? 'accepted' : 'rejected'
  const saved = await deps.db.transaction(async (tx) => {
    const { access, item, story } = await lockItem(tx, caller.me, key, id, ({ actor }) =>
      assertCan(actor, 'memory.curate'),
    )
    if (item.status !== 'proposed') {
      throw new HttpError(409, 'memory_not_proposed', 'Only a proposed item can be accepted or rejected.')
    }
    const [row] = await tx
      .update(memoryItems)
      .set({ status, decidedById: caller.me.user.id, decidedAt: new Date(), decisionComment: comment || null })
      .where(eq(memoryItems.id, item.id))
      .returning()
    await record(tx, caller, access, row!, `memory.${status}`, summary(item), summary(row!))
    return { access, row: row!, storyNumber: story?.number ?? null }
  })
  announce(deps.bus, caller, saved, status)
  return toMemoryItem(saved.row)
}

/** Keeps the item, but leaves it out of lists and searches unless asked for. Archiving it again changes nothing. */
export async function archiveMemory(deps: MemoryDeps, caller: Caller, key: string, id: string): Promise<MemoryItem> {
  const saved = await deps.db.transaction(async (tx) => {
    const { access, item, story } = await lockItem(tx, caller.me, key, id)
    const storyNumber = story?.number ?? null
    if (item.status === 'archived') return { access, row: item, storyNumber, changed: false }
    const [row] = await tx
      .update(memoryItems)
      .set({ status: 'archived', pinned: false })
      .where(eq(memoryItems.id, item.id))
      .returning()
    await record(tx, caller, access, row!, 'memory.archived', summary(item), summary(row!))
    return { access, row: row!, storyNumber, changed: true }
  })
  if (saved.changed) announce(deps.bus, caller, saved, 'archived')
  return toMemoryItem(saved.row)
}

/** The story of the item decides who may change it. An item whose story was deleted is nobody's own. */
function assertMayWrite({ actor }: ProjectAccess, scope: MemoryScope, story: Story | null): void {
  if (scope === 'project') assertCan(actor, 'memory.curate')
  else assertCan(actor, 'memory.write', { ownerId: story?.assigneeId ?? null })
}

/** Anything but a uuid would make the database fail. */
const isId = (id: string) => RunSchema.shape.id.safeParse(id).success

async function findStoryById(tx: Transaction, { project }: ProjectAccess, id: string): Promise<Story | null> {
  const [story] = await tx
    .select({ id: stories.id, number: stories.number, assigneeId: stories.assigneeId })
    .from(stories)
    .where(and(eq(stories.id, id), eq(stories.projectId, project.id)))
  return story ?? null
}

/** The run that writes an item is one of this project, and for a story item one on that story. */
async function assertRunOf(tx: Transaction, { project }: ProjectAccess, runId: string, storyId: string | null) {
  const [run] = await tx
    .select({ storyId: runs.storyId })
    .from(runs)
    .where(and(eq(runs.id, runId), eq(runs.projectId, project.id)))
  if (!run) throw notFound('There is no such run.')
  if (storyId && run.storyId !== storyId) {
    throw new HttpError(409, 'run_of_another_story', 'That run is not on this story.')
  }
}

/** For a change: the item, after its project is locked, once the caller is known to be allowed to change it. */
async function lockItem(
  tx: Transaction,
  me: Me,
  key: string,
  id: string,
  assertMay: typeof assertMayWrite = assertMayWrite,
) {
  const access = await lockProject(tx, me, key, 'project.view')
  const [item] = isId(id)
    ? await tx
        .select()
        .from(memoryItems)
        .where(and(eq(memoryItems.id, id), eq(memoryItems.projectId, access.project.id)))
        .for('no key update')
    : []
  if (!item) throw notFound('There is no such memory item.')
  const story = item.storyId ? await findStoryById(tx, access, item.storyId) : null
  assertMay(access, item.scope, story)
  return { access, item, story }
}

/** What the audit log keeps of an item. Not its content, which can hold anything. */
const summary = ({ scope, kind, status, title, pinned }: Row) => ({ scope, kind, status, title, pinned })

const record = (
  tx: Transaction,
  caller: Caller,
  { project }: ProjectAccess,
  row: Row,
  action: string,
  before: Record<string, unknown> | null,
  after: Record<string, unknown>,
) =>
  recordAudit(tx, auditEntry(caller, project, { action, targetType: 'memory_item', targetId: row.id, before, after }))

/** Call it after the change is committed. */
function announce(
  bus: EventBus | undefined,
  { me }: Caller,
  { access: { project }, row, storyNumber }: { access: ProjectAccess; row: Row; storyNumber: number | null },
  action: string,
): void {
  bus?.publish({
    orgId: project.orgId,
    projectId: project.id,
    event: {
      type: 'memory.changed',
      projectKey: project.key,
      memoryId: row.id,
      storyNumber,
      action,
      actorId: me.user.id,
    },
  })
}

/**
 * Embeds a saved item, so that a search by meaning finds it at once. The item is already saved, so nothing that goes
 * wrong here fails the request. Returns the row as it is now.
 */
async function embed(
  { db, ai }: MemoryDeps,
  row: Row,
  { embedTimeoutMs = EMBED_TIMEOUT_MS, onEmbedFailure }: EmbedOptions = {},
): Promise<Row> {
  const searchable = (SEARCHABLE_STATUSES as readonly string[]).includes(row.status)
  if (!ai?.embeddingsAvailable || !searchable) return row
  const model = ai.embeddingModel!
  try {
    const [vector] = await ai.embed([embeddingText(row.title, row.content)], {
      signal: AbortSignal.timeout(embedTimeoutMs),
    })
    const [embedded] = await db
      .update(memoryItems)
      .set({
        embedding: vector!,
        embeddingModel: model,
        embeddingHash: embeddingHash(model, row.title, row.content),
        embeddedAt: new Date(),
        // The item did not change.
        updatedAt: row.updatedAt,
      })
      // Not when the text has changed meanwhile: the vector would be of the old one.
      .where(and(eq(memoryItems.id, row.id), eq(memoryItems.title, row.title), eq(memoryItems.content, row.content)))
      .returning()
    return embedded ?? row
  } catch (error) {
    onEmbedFailure?.(error)
    return row
  }
}
