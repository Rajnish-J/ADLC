// Projects and their members.
import { isDeepStrictEqual } from 'node:util'
import {
  actorFor,
  areStorableSettings,
  can,
  canChangeMember,
  codeToAiOf,
  DEFAULT_BOARD_COLUMNS,
  suggestProjectKey,
  UserSchema,
  type AddMemberInput,
  type CreateProjectInput,
  type Me,
  type Member,
  type MemberList,
  type Permission,
  type ProjectDetails,
  type ProjectList,
  type ProjectRole,
  type UpdateMemberInput,
  type UpdateProjectInput,
} from '@adlc/contracts'
import { and, asc, eq, isNull, sql } from 'drizzle-orm'
import { clientOf, recordAudit, type NewAuditEntry, type RequestOrigin } from '../audit/record.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import type { Db } from '../db/client.js'
import { agents, projectAgents, projectBoards, projectMembers, projects, users, workflows } from '../db/schema.js'
import { forbidden, HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import type { OrchestratorClient } from '../orchestrator/client.js'
import { cancelRunsWithoutAccess } from '../runs/revoke.js'

/** Who makes a change. */
export type Caller = { me: Me } & RequestOrigin

export type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0]
export type ProjectRow = typeof projects.$inferSelect

const toDetails = ({ project, actor }: ProjectAccess): ProjectDetails => ({
  project: {
    id: project.id,
    key: project.key,
    name: project.name,
    description: project.description,
    settings: project.settings,
    archivedAt: project.archivedAt?.toISOString() ?? null,
    createdAt: project.createdAt.toISOString(),
  },
  role: actor.projectRole,
})

const toMember = (user: typeof users.$inferSelect, membership: typeof projectMembers.$inferSelect): Member => ({
  user: {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    avatarUrl: user.avatarUrl,
    orgRole: user.orgRole,
  },
  role: membership.role,
  createdAt: membership.createdAt.toISOString(),
})

/**
 * For a change: the project and the caller's role, read after the project is locked. Changes of one project therefore
 * happen one after the other, so none of them works with a role, an owner or a state that another is replacing.
 */
export async function lockProject(
  tx: Transaction,
  me: Me,
  key: string,
  permission: Permission,
): Promise<ProjectAccess> {
  // "no key update" lets other transactions go on adding rows that belong to the project.
  await tx
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.orgId, me.organization.id), eq(projects.key, key.toUpperCase())))
    .for('no key update')
  const access = await loadProjectAccess(tx, me, key)
  assertCan(access.actor, permission)
  return access
}

/** The audit entry of a change the caller makes in a project. */
export function auditEntry(
  { me, ...origin }: Caller,
  project: ProjectRow,
  entry: Pick<NewAuditEntry, 'action' | 'targetType' | 'targetId' | 'before' | 'after'>,
): NewAuditEntry {
  // How the caller signed in goes with the new values, or with the old ones when something was removed.
  const { authMethod } = origin
  return {
    ...entry,
    ...(entry.after ? { after: { ...entry.after, authMethod } } : { before: { ...entry.before, authMethod } }),
    orgId: project.orgId,
    projectId: project.id,
    actorId: me.user.id,
    client: clientOf(origin),
  }
}

/** Records a change of a project by the caller. */
async function record(
  tx: Transaction,
  caller: Caller,
  project: ProjectRow,
  entry: Pick<NewAuditEntry, 'action' | 'targetType' | 'targetId' | 'before' | 'after'>,
): Promise<void> {
  await recordAudit(tx, auditEntry(caller, project, entry))
}

/** Call it after the change is committed. */
export function announce(bus: EventBus | undefined, { me }: Caller, project: ProjectRow, action: string): void {
  const event = { type: 'project.changed', projectKey: project.key, action, actorId: me.user.id } as const
  bus?.publish({ orgId: project.orgId, projectId: project.id, event })
}

/** The active projects the caller may see. */
export async function listProjects(db: Db, me: Me): Promise<ProjectList> {
  const rows = await db
    .select({ project: projects, role: projectMembers.role })
    .from(projects)
    .leftJoin(projectMembers, and(eq(projectMembers.projectId, projects.id), eq(projectMembers.userId, me.user.id)))
    .where(and(eq(projects.orgId, me.organization.id), isNull(projects.archivedAt)))
    .orderBy(asc(projects.name), asc(projects.key))
  return {
    projects: rows
      .map(({ project, role }) => ({ project, actor: actorFor(me.user, role) }))
      .filter(({ actor }) => can(actor, 'project.view'))
      .map(toDetails),
  }
}

export async function getProject(db: Db, me: Me, key: string): Promise<ProjectDetails> {
  return toDetails(await loadProjectAccess(db, me, key))
}

/** How many numbered keys are tried before the caller has to choose one. */
const MAX_KEY_ATTEMPTS = 1000

/** Adds the project under the key asked for, or else under the first free one made from its name. */
async function insertProject(tx: Transaction, orgId: string, input: CreateProjectInput): Promise<ProjectRow> {
  const { key, name, description } = input
  const base = key ?? suggestProjectKey(name)
  for (let attempt = 1; attempt <= (key ? 1 : MAX_KEY_ATTEMPTS); attempt++) {
    const suffix = attempt === 1 ? '' : String(attempt)
    const [project] = await tx
      .insert(projects)
      .values({ orgId, name, description, key: base.slice(0, 10 - suffix.length) + suffix })
      .onConflictDoNothing()
      .returning()
    if (project) return project
  }
  const message = key ? `The key ${key} is already taken.` : 'Choose a key for the project.'
  throw new HttpError(409, 'key_taken', message)
}

/**
 * A new project, with the caller as its owner, the default board, its own copies of the workflow templates and the
 * built-in agents turned on.
 */
export async function createProject(
  db: Db,
  caller: Caller,
  input: CreateProjectInput,
  bus?: EventBus,
): Promise<ProjectDetails> {
  const { me } = caller
  assertCan(actorFor(me.user), 'project.create')
  const project = await db.transaction(async (tx) => {
    const created = await insertProject(tx, me.organization.id, input)
    await tx.insert(projectMembers).values({ projectId: created.id, userId: me.user.id, role: 'owner' })
    await setUpCatalog(tx, created.id)
    await setUpBoard(tx, created.id)
    await record(tx, caller, created, {
      action: 'project.created',
      targetType: 'project',
      targetId: created.id,
      after: { key: created.key, name: created.name, description: created.description },
    })
    return created
  })
  announce(bus, caller, project, 'created')
  return toDetails({ project, actor: actorFor(me.user, 'owner') })
}

/** The saved settings with a change applied: each key sent replaces the saved one, and null removes it. */
function mergeSettings(current: ProjectRow['settings'], change: Record<string, unknown>): ProjectRow['settings'] {
  const merged = Object.fromEntries(Object.entries({ ...current, ...change }).filter(([, value]) => value !== null))
  if (!areStorableSettings(merged)) {
    throw new HttpError(400, 'invalid_request', 'These settings are too large to save.')
  }
  return merged
}

/** With a bus, tells open clients about the change once it is saved. */
export async function updateProject(
  db: Db,
  caller: Caller,
  key: string,
  input: UpdateProjectInput,
  bus?: EventBus,
): Promise<ProjectDetails> {
  let changed: ProjectRow | undefined
  const details = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'project.update')
    const current = access.project

    const fields = (['name', 'description'] as const).filter(
      (field) => input[field] !== undefined && input[field] !== current[field],
    )
    const settings = input.settings ? mergeSettings(current.settings, input.settings) : current.settings
    const settingsKeys = Object.keys(input.settings ?? {}).filter(
      (name) => !isDeepStrictEqual(current.settings[name], settings[name]),
    )
    if (fields.length === 0 && settingsKeys.length === 0) return toDetails(access)

    const [project] = await tx
      .update(projects)
      .set({ name: input.name, description: input.description, settings })
      .where(eq(projects.id, current.id))
      .returning()
    const valuesOf = (row: ProjectRow) => Object.fromEntries(fields.map((field) => [field, row[field]]))
    await record(tx, caller, project!, {
      action: 'project.updated',
      targetType: 'project',
      targetId: current.id,
      before: valuesOf(current),
      // Settings can hold anything, secrets included, and the log is kept for good. So only their names go in. Consent
      // to send code away is yes or no, and the log should say which.
      after: {
        ...valuesOf(project!),
        ...(settingsKeys.length > 0 ? { settingsKeys } : {}),
        ...(settingsKeys.includes('codeToAi') ? { codeToAi: codeToAiOf(settings) } : {}),
      },
    })
    changed = project
    return toDetails({ ...access, project: project! })
  })
  if (changed) announce(bus, caller, changed, 'updated')
  return details
}

/** Hides the project from everyone. Nothing in it is deleted. */
export async function archiveProject(db: Db, caller: Caller, key: string, bus?: EventBus): Promise<ProjectDetails> {
  const access = await db.transaction(async (tx) => {
    const found = await lockProject(tx, caller.me, key, 'project.update')
    const [project] = await tx
      .update(projects)
      .set({ archivedAt: sql`now()` })
      .where(eq(projects.id, found.project.id))
      .returning()
    await record(tx, caller, project!, {
      action: 'project.archived',
      targetType: 'project',
      targetId: project!.id,
      before: { archivedAt: null },
      after: { archivedAt: project!.archivedAt!.toISOString() },
    })
    return { ...found, project: project! }
  })
  announce(bus, caller, access.project, 'archived')
  return toDetails(access)
}

/** The members of a project whose accounts still exist, with their users. */
const selectMembers = (db: Pick<Db, 'select'>, projectId: string, userId?: string) =>
  db
    .select({ user: users, membership: projectMembers })
    .from(projectMembers)
    .innerJoin(users, eq(users.id, projectMembers.userId))
    .where(
      and(
        eq(projectMembers.projectId, projectId),
        userId === undefined ? undefined : eq(projectMembers.userId, userId),
        isNull(users.deletedAt),
      ),
    )
    .orderBy(asc(users.displayName), asc(users.id))

export async function listMembers(db: Db, me: Me, key: string): Promise<MemberList> {
  const { project } = await loadProjectAccess(db, me, key)
  const rows = await selectMembers(db, project.id)
  return { members: rows.map(({ user, membership }) => toMember(user, membership)) }
}

/** Refuses a change of role that the caller may not make. `from` is null to add someone, `to` is null to remove them. */
function assertCanChangeMember({ actor }: ProjectAccess, from: ProjectRole | null, to: ProjectRole | null): void {
  if (!canChangeMember(actor, from, to)) throw forbidden('Your role does not allow this change of members.')
}

const isThisMember = (projectId: string, userId: string) =>
  and(eq(projectMembers.projectId, projectId), eq(projectMembers.userId, userId))

async function findMember(tx: Transaction, projectId: string, userId: string) {
  // Anything but a user id would make the database fail instead of finding nobody.
  const [found] = UserSchema.shape.id.safeParse(userId).success ? await selectMembers(tx, projectId, userId) : []
  if (!found) throw notFound('There is no such member.')
  return found
}

/** A project keeps at least one owner. Call it before one of them stops being an owner. */
async function assertAnotherOwner(tx: Transaction, projectId: string): Promise<void> {
  const owners = (await selectMembers(tx, projectId)).filter(({ membership }) => membership.role === 'owner')
  if (owners.length <= 1) throw new HttpError(409, 'last_owner', 'A project needs at least one owner.')
}

export async function addMember(
  db: Db,
  caller: Caller,
  key: string,
  { email, role }: AddMemberInput,
  bus?: EventBus,
): Promise<Member> {
  const { project, member } = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'project.manage_members')
    // Before the address is looked up, so that a refusal says nothing about who has an account.
    assertCanChangeMember(access, null, role)
    const { project } = access
    const [user] = await tx
      .select()
      .from(users)
      .where(and(eq(users.orgId, project.orgId), eq(users.email, email), isNull(users.deletedAt)))
    if (!user) throw notFound('There is no user with that email address.')

    const [membership] = await tx
      .insert(projectMembers)
      .values({ projectId: project.id, userId: user.id, role })
      .onConflictDoNothing()
      .returning()
    if (!membership) throw new HttpError(409, 'already_member', 'That person is already a member of the project.')
    await record(tx, caller, project, {
      action: 'member.added',
      targetType: 'user',
      targetId: user.id,
      after: { role },
    })
    return { project, member: toMember(user, membership) }
  })
  announce(bus, caller, project, 'member.added')
  return member
}

export async function updateMember(
  db: Db,
  caller: Caller,
  key: string,
  userId: string,
  { role }: UpdateMemberInput,
  bus?: EventBus,
  orchestrator?: OrchestratorClient | null,
): Promise<Member> {
  let changed: ProjectRow | undefined
  const member = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'project.manage_members')
    const { project } = access
    const { user, membership } = await findMember(tx, project.id, userId)
    assertCanChangeMember(access, membership.role, role)
    if (membership.role === role) return toMember(user, membership)
    if (membership.role === 'owner') await assertAnotherOwner(tx, project.id)

    await tx.update(projectMembers).set({ role }).where(isThisMember(project.id, user.id))
    await record(tx, caller, project, {
      action: 'member.role_changed',
      targetType: 'user',
      targetId: user.id,
      before: { role: membership.role },
      after: { role },
    })
    changed = project
    return toMember(user, { ...membership, role })
  })
  if (changed) {
    announce(bus, caller, changed, 'member.updated')
    // A role that may no longer run workflows ends the runs of the member (#134).
    await cancelRunsWithoutAccess({ db, bus, orchestrator }, caller, member.user.id, 'project_role_changed', [
      changed.id,
    ])
  }
  return member
}

export async function removeMember(
  db: Db,
  caller: Caller,
  key: string,
  userId: string,
  bus?: EventBus,
  orchestrator?: OrchestratorClient | null,
): Promise<void> {
  const project = await db.transaction(async (tx) => {
    const access = await lockProject(tx, caller.me, key, 'project.manage_members')
    const { project } = access
    const { user, membership } = await findMember(tx, project.id, userId)
    assertCanChangeMember(access, membership.role, null)
    if (membership.role === 'owner') await assertAnotherOwner(tx, project.id)

    await tx.delete(projectMembers).where(isThisMember(project.id, user.id))
    await record(tx, caller, project, {
      action: 'member.removed',
      targetType: 'user',
      targetId: user.id,
      before: { role: membership.role },
      after: null,
    })
    return project
  })
  announce(bus, caller, project, 'member.removed')
  // Ends the runs the person can no longer drive here (#134). An org admin keeps access, and their runs.
  await cancelRunsWithoutAccess({ db, bus, orchestrator }, caller, userId, 'member_removed', [project.id])
}

/**
 * Gives a project its own copies of the workflow templates, unless it has workflows, and turns on the built-in agents.
 * The seed uses it too. It checks nothing: the caller does.
 */
export async function setUpCatalog(tx: Transaction, projectId: string): Promise<void> {
  const [workflow] = await tx.select().from(workflows).where(eq(workflows.projectId, projectId)).limit(1)
  if (!workflow) {
    await tx.insert(workflows).values(
      WORKFLOW_TEMPLATES.map((spec, i) => ({
        projectId,
        name: spec.name,
        description: spec.description,
        isDefault: i === 0,
        spec,
      })),
    )
  }
  const builtins = await tx.select({ agentId: agents.id }).from(agents).where(isNull(agents.projectId))
  // An insert needs at least one row, and a database that was never seeded has no built-in agents.
  if (builtins.length === 0) return
  // An agent that somebody turned off stays off.
  await tx
    .insert(projectAgents)
    .values(builtins.map(({ agentId }) => ({ projectId, agentId })))
    .onConflictDoNothing()
}

/** Gives a project the default board, unless it has a board. The seed uses it too. It checks nothing. */
export async function setUpBoard(tx: Transaction, projectId: string): Promise<void> {
  const [board] = await tx.select().from(projectBoards).where(eq(projectBoards.projectId, projectId)).limit(1)
  if (board) return
  await tx
    .insert(projectBoards)
    .values({ projectId, name: 'Board', isDefault: true, columns: [...DEFAULT_BOARD_COLUMNS] })
}
