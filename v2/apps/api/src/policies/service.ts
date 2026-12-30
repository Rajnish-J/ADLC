// The rules and guidelines of a project and of its people, and the exceptions from the rules. The orchestrator checks
// runs against them (services/orchestrator/app/policies). What they mean is in ADR 0013.
import {
  DEFAULT_PROJECT_RULES,
  EXCEPTED_KINDS,
  overruled,
  SECRETS_RULE,
  type AddExceptionInput,
  type Guidelines,
  type GuidelinesOverview,
  type Me,
  type PolicyException,
  type PolicyExceptionList,
  type PolicyOverview,
  type PolicyRule,
  type PolicySet,
  type SaveGuidelinesInput,
  type SavePoliciesInput,
} from '@adlc/contracts'
import { and, desc, eq, isNull, sql } from 'drizzle-orm'
import { isDeepStrictEqual } from 'node:util'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { guidelines, policies, policyExceptions, users } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { announce, auditEntry, lockProject, type Caller, type Transaction } from '../projects/service.js'
import { staleVersion } from '../stories/common.js'

export interface PolicyDeps {
  db: Db
  bus: EventBus
}

type Reader = Pick<Db, 'select'>
type Table = typeof policies | typeof guidelines

/** The row of the project, or of one person in it. */
const ownedBy = (table: Table, projectId: string, userId: string | null) =>
  and(eq(table.projectId, projectId), userId === null ? isNull(table.userId) : eq(table.userId, userId))

async function readRules(db: Reader, projectId: string, userId: string | null): Promise<PolicySet> {
  const [row] = await db
    .select()
    .from(policies)
    .where(ownedBy(policies, projectId, userId))
  if (row) return { rules: row.rules, version: row.version, updatedAt: row.updatedAt.toISOString() }
  return { rules: userId === null ? [...DEFAULT_PROJECT_RULES] : [], version: 0, updatedAt: null }
}

async function readGuidelines(db: Reader, projectId: string, userId: string | null): Promise<Guidelines> {
  const [row] = await db
    .select()
    .from(guidelines)
    .where(ownedBy(guidelines, projectId, userId))
  return row
    ? { text: row.text, version: row.version, updatedAt: row.updatedAt.toISOString() }
    : { text: '', version: 0, updatedAt: null }
}

async function rulesFor(db: Reader, projectId: string, userId: string): Promise<PolicyOverview> {
  const project = await readRules(db, projectId, null)
  const mine = await readRules(db, projectId, userId)
  return { platform: [SECRETS_RULE], project, mine, overruled: overruled(mine.rules, project.rules) }
}

const guidelinesFor = async (db: Reader, projectId: string, userId: string): Promise<GuidelinesOverview> => ({
  project: await readGuidelines(db, projectId, null),
  mine: await readGuidelines(db, projectId, userId),
})

export async function getPolicies(db: Db, me: Me, key: string): Promise<PolicyOverview> {
  const { project } = await loadProjectAccess(db, me, key)
  return rulesFor(db, project.id, me.user.id)
}

export async function getGuidelines(db: Db, me: Me, key: string): Promise<GuidelinesOverview> {
  const { project } = await loadProjectAccess(db, me, key)
  return guidelinesFor(db, project.id, me.user.id)
}

/** Whose they are: those of the project, or those of the caller. */
export type Owner = 'project' | 'mine'

async function lockFor(tx: Transaction, { me }: Caller, key: string, owner: Owner) {
  const access = await lockProject(tx, me, key, owner === 'project' ? 'policy.manage' : 'project.view')
  if (owner === 'mine') assertCan(access.actor, 'policy.personal', { ownerId: me.user.id })
  return access
}

export async function savePolicies(
  { db, bus }: PolicyDeps,
  caller: Caller,
  key: string,
  owner: Owner,
  { rules, version }: SavePoliciesInput,
): Promise<PolicyOverview> {
  const userId = caller.me.user.id
  const { overview, project } = await db.transaction(async (tx) => {
    const { project } = await lockFor(tx, caller, key, owner)
    const ownerId = owner === 'project' ? null : userId
    const before = await readRules(tx, project.id, ownerId)
    if (before.version !== version) throw staleVersion()
    const taken = new Set<string>([SECRETS_RULE.id])
    if (ownerId) for (const rule of (await readRules(tx, project.id, null)).rules) taken.add(rule.id)
    if (rules.some(({ id }) => taken.has(id))) {
      throw new HttpError(400, 'invalid_request', 'A rule has the id of another one. Give it an id of its own.')
    }
    const values = { rules, version: version + 1, updatedBy: userId, updatedAt: new Date() }
    if (version === 0) await tx.insert(policies).values({ projectId: project.id, userId: ownerId, ...values })
    else
      await tx
        .update(policies)
        .set(values)
        .where(ownedBy(policies, project.id, ownerId))
    const changed = changes(before.rules, rules)
    await recordAudit(
      tx,
      auditEntry(caller, project, {
        action: ownerId ? 'policy.personal.updated' : 'policy.updated',
        targetType: 'project',
        targetId: project.id,
        before: { version, rules: changed.before },
        after: { version: version + 1, rules: changed.after },
      }),
    )
    return { overview: await rulesFor(tx, project.id, userId), project }
  })
  announce(bus, caller, project, 'policies')
  return overview
}

/** The rules that are not the same in both, so that the audit log shows what somebody did and not all rules again. */
function changes(before: PolicyRule[], after: PolicyRule[]) {
  const without = (all: PolicyRule[], others: PolicyRule[]) =>
    all.filter((rule) => !others.some((other) => isDeepStrictEqual(rule, other)))
  return { before: without(before, after), after: without(after, before) }
}

export async function saveGuidelines(
  { db, bus }: PolicyDeps,
  caller: Caller,
  key: string,
  owner: Owner,
  { text, version }: SaveGuidelinesInput,
): Promise<GuidelinesOverview> {
  const userId = caller.me.user.id
  const { overview, project } = await db.transaction(async (tx) => {
    const { project } = await lockFor(tx, caller, key, owner)
    const ownerId = owner === 'project' ? null : userId
    const before = await readGuidelines(tx, project.id, ownerId)
    if (before.version !== version) throw staleVersion()
    // An empty text stays as a row, so that the next version is a new one.
    const values = { text, version: version + 1, updatedBy: userId, updatedAt: new Date() }
    if (version === 0) await tx.insert(guidelines).values({ projectId: project.id, userId: ownerId, ...values })
    else
      await tx
        .update(guidelines)
        .set(values)
        .where(ownedBy(guidelines, project.id, ownerId))
    // The text stays out: the audit log can never be edited, and people type anything into it.
    await recordAudit(
      tx,
      auditEntry(caller, project, {
        action: ownerId ? 'guidelines.personal.updated' : 'guidelines.updated',
        targetType: 'project',
        targetId: project.id,
        before: { version, length: before.text.length },
        after: { version: version + 1, length: text.length },
      }),
    )
    return { overview: await guidelinesFor(tx, project.id, userId), project }
  })
  announce(bus, caller, project, 'guidelines')
  return overview
}

// Exceptions

/** How many the list gives. */
const EXCEPTIONS_LISTED = 500

function toException(row: typeof policyExceptions.$inferSelect, displayName: string | null): PolicyException {
  const { id, ruleId, kind, path, fingerprint, reason, createdBy } = row
  return {
    id,
    ruleId,
    kind,
    path,
    fingerprint,
    reason,
    createdBy: createdBy && displayName !== null ? { id: createdBy, displayName } : null,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
    endedAt: row.endedAt?.toISOString() ?? null,
  }
}

export async function listExceptions(db: Db, me: Me, key: string): Promise<PolicyExceptionList> {
  const { project } = await loadProjectAccess(db, me, key)
  const rows = await db
    .select({ exception: policyExceptions, displayName: users.displayName })
    .from(policyExceptions)
    .leftJoin(users, eq(users.id, policyExceptions.createdBy))
    .where(eq(policyExceptions.projectId, project.id))
    .orderBy(desc(policyExceptions.createdAt), desc(policyExceptions.id))
    .limit(EXCEPTIONS_LISTED)
  return { exceptions: rows.map(({ exception, displayName }) => toException(exception, displayName)) }
}

export async function addException(
  { db, bus }: PolicyDeps,
  caller: Caller,
  key: string,
  { ruleId, path, fingerprint, reason, days }: AddExceptionInput,
): Promise<PolicyException> {
  const { user } = caller.me
  const { row, project } = await db.transaction(async (tx) => {
    const { project } = await lockProject(tx, caller.me, key, 'policy.except')
    const { rules } = await readRules(tx, project.id, null)
    // Nobody can make an exception from a rule that a person set for their own runs.
    const rule = [SECRETS_RULE, ...rules].find(({ id }) => id === ruleId)
    if (!rule) throw notFound('The project has no such rule.')
    const kind = EXCEPTED_KINDS.find((one) => one === rule.kind)
    if (!kind) throw new HttpError(400, 'invalid_request', 'There can be no exception from this rule. Change the rule.')
    if (kind === 'secrets' && !fingerprint) {
      throw new HttpError(400, 'invalid_request', 'Name the secret that was found. Others in the file still count.')
    }
    const [row] = await tx
      .insert(policyExceptions)
      .values({
        projectId: project.id,
        ruleId,
        kind,
        path,
        fingerprint: fingerprint ?? null,
        reason,
        createdBy: user.id,
        // By the clock of the database, which also says when it is over.
        expiresAt: sql`now() + make_interval(days => ${days})`,
      })
      .returning()
    // The reason stays out, like every text that people type. The exception keeps it.
    const after = { ruleId, kind, path, fingerprint: fingerprint ?? null, expiresAt: row!.expiresAt.toISOString() }
    const entry = { action: 'policy.exception.added', targetType: 'policy_exception', targetId: row!.id }
    await recordAudit(tx, auditEntry(caller, project, { ...entry, before: null, after }))
    return { row: row!, project }
  })
  announce(bus, caller, project, 'policies')
  return toException(row, user.displayName)
}

/** Ends it now. The list keeps it. Ending it again changes nothing. */
export async function endException({ db, bus }: PolicyDeps, caller: Caller, key: string, id: string): Promise<void> {
  const ended = await db.transaction(async (tx) => {
    const { project } = await lockProject(tx, caller.me, key, 'policy.except')
    const mine = and(eq(policyExceptions.id, id), eq(policyExceptions.projectId, project.id))
    const [found] = await tx.select().from(policyExceptions).where(mine)
    if (!found) throw notFound('There is no such exception.')
    if (found.endedAt) return null
    await tx
      .update(policyExceptions)
      .set({ endedAt: sql`now()`, endedBy: caller.me.user.id })
      .where(mine)
    const { ruleId, kind, path } = found
    const entry = { action: 'policy.exception.ended', targetType: 'policy_exception', targetId: id }
    await recordAudit(tx, auditEntry(caller, project, { ...entry, before: { ruleId, kind, path }, after: null }))
    return project
  })
  if (ended) announce(bus, caller, ended, 'policies')
}
