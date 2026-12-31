// The organization of the caller: its directory, its settings and who its admins are.
import {
  actorFor,
  PUBLIC_EMAIL_DOMAINS,
  type Me,
  type OrgMembers,
  type OrgRole,
  type OrgSettings,
  type UpdateOrgSettingsInput,
  type User,
} from '@adlc/contracts'
import { and, asc, count, eq, inArray, isNull } from 'drizzle-orm'
import { clientOf, recordAudit, type NewAuditEntry } from '../audit/record.js'
import { assertCan } from '../auth/access.js'
import { revokeUserSessions } from '../auth/sessions.js'
import type { Db } from '../db/client.js'
import { organizationEmailDomains, organizations, users } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { OrchestratorClient } from '../orchestrator/client.js'
import type { Caller, Transaction } from '../projects/service.js'
import { cancelRunsWithoutAccess } from '../runs/revoke.js'

const toUser = (row: typeof users.$inferSelect): User => ({
  id: row.id,
  email: row.email,
  displayName: row.displayName,
  avatarUrl: row.avatarUrl,
  orgRole: row.orgRole,
})

/** The people of the organization who have not been deleted. */
const activeUsers = (orgId: string) => and(eq(users.orgId, orgId), isNull(users.deletedAt))

/** Every signed-in person may read it: it is how members are picked. */
export async function listOrgMembers(db: Db, me: Me): Promise<OrgMembers> {
  const rows = await db
    .select()
    .from(users)
    .where(activeUsers(me.organization.id))
    .orderBy(asc(users.displayName), asc(users.email))
  return { users: rows.map(toUser) }
}

async function readSettings(db: Pick<Db, 'select'>, orgId: string): Promise<OrgSettings> {
  const [organization] = await db
    .select({ id: organizations.id, name: organizations.name, slug: organizations.slug })
    .from(organizations)
    .where(eq(organizations.id, orgId))
  const domains = await db
    .select({ domain: organizationEmailDomains.domain })
    .from(organizationEmailDomains)
    .where(eq(organizationEmailDomains.orgId, orgId))
  return { organization: organization!, emailDomains: domains.map(({ domain }) => domain).sort() }
}

export async function getOrgSettings(db: Db, me: Me): Promise<OrgSettings> {
  assertCan(actorFor(me.user), 'org.manage')
  return readSettings(db, me.organization.id)
}

/**
 * For a change: locks the organization, then checks the caller's role as it is now. Changes therefore happen one after
 * the other, so two admins cannot demote each other and leave none.
 */
async function lockOrganization(tx: Transaction, me: Me): Promise<void> {
  // "no key update" lets other transactions go on adding rows that belong to the organization.
  await tx
    .select({ id: organizations.id })
    .from(organizations)
    .where(eq(organizations.id, me.organization.id))
    .for('no key update')
  const [caller] = await tx.select({ orgRole: users.orgRole }).from(users).where(eq(users.id, me.user.id))
  assertCan(actorFor({ id: me.user.id, orgRole: caller!.orgRole }), 'org.manage')
}

/** Records a change by the caller in their organization. */
async function record(
  tx: Transaction,
  { me, ...origin }: Caller,
  entry: Pick<NewAuditEntry, 'action' | 'targetType' | 'targetId'> & {
    before: Record<string, unknown>
    after: Record<string, unknown>
  },
): Promise<void> {
  await recordAudit(tx, {
    ...entry,
    after: { ...entry.after, authMethod: origin.authMethod },
    orgId: me.organization.id,
    actorId: me.user.id,
    client: clientOf(origin),
  })
}

async function replaceDomains(tx: Transaction, orgId: string, current: string[], next: string[]): Promise<void> {
  const added = next.filter((domain) => !current.includes(domain))
  const removed = current.filter((domain) => !next.includes(domain))
  // Only new ones are checked, so a list that already holds one can still be changed.
  const open = added.filter((domain) => PUBLIC_EMAIL_DOMAINS.includes(domain))
  if (open.length > 0) {
    const details = open.map((domain) => ({ path: 'emailDomains', message: `${domain} is a public mail provider.` }))
    throw new HttpError(400, 'invalid_request', 'Anyone can get an address at a public mail provider.', details)
  }
  if (removed.length > 0) {
    await tx
      .delete(organizationEmailDomains)
      .where(and(eq(organizationEmailDomains.orgId, orgId), inArray(organizationEmailDomains.domain, removed)))
  }
  if (added.length === 0) return
  const inserted = await tx
    .insert(organizationEmailDomains)
    .values(added.map((domain) => ({ domain, orgId })))
    .onConflictDoNothing()
    .returning()
  // The organization is locked, so a conflict can only be with another one.
  if (inserted.length < added.length) {
    throw new HttpError(409, 'domain_taken', 'Another organization uses one of these domains.')
  }
}

export async function updateOrgSettings(db: Db, caller: Caller, input: UpdateOrgSettingsInput): Promise<OrgSettings> {
  const { me } = caller
  assertCan(actorFor(me.user), 'org.manage')
  return db.transaction(async (tx) => {
    await lockOrganization(tx, me)
    const orgId = me.organization.id
    const current = await readSettings(tx, orgId)
    const before: Record<string, unknown> = {}
    const after: Record<string, unknown> = {}
    if (input.name !== undefined && input.name !== current.organization.name) {
      await tx.update(organizations).set({ name: input.name }).where(eq(organizations.id, orgId))
      before.name = current.organization.name
      after.name = input.name
    }
    if (input.emailDomains && input.emailDomains.join() !== current.emailDomains.join()) {
      await replaceDomains(tx, orgId, current.emailDomains, input.emailDomains)
      before.emailDomains = current.emailDomains
      after.emailDomains = input.emailDomains
    }
    if (Object.keys(after).length === 0) return current
    const entry = { action: 'organization.updated', targetType: 'organization', targetId: orgId, before, after }
    await record(tx, caller, entry)
    return readSettings(tx, orgId)
  })
}

/**
 * Makes someone an org admin, or a member again, and signs them out everywhere. The organization always keeps at least
 * one admin.
 */
export async function setOrgRole(
  db: Db,
  caller: Caller,
  userId: string,
  orgRole: OrgRole,
  orchestrator?: OrchestratorClient | null,
): Promise<User> {
  const { me } = caller
  assertCan(actorFor(me.user), 'org.manage')
  const { user, changed } = await db.transaction(async (tx) => {
    await lockOrganization(tx, me)
    const orgId = me.organization.id
    const [target] = await tx
      .select()
      .from(users)
      .where(and(activeUsers(orgId), eq(users.id, userId)))
    if (!target) throw notFound('There is no such person.')
    if (target.orgRole === orgRole) return { user: toUser(target), changed: false }
    if (target.orgRole === 'org_admin') {
      const [admins] = await tx
        .select({ total: count() })
        .from(users)
        .where(and(activeUsers(orgId), eq(users.orgRole, 'org_admin')))
      if (admins!.total <= 1) {
        throw new HttpError(409, 'last_admin', 'The organization needs an admin. Make someone else one first.')
      }
    }
    await tx.update(users).set({ orgRole }).where(eq(users.id, userId))
    // The new role starts with a new sign-in (ADR 0006, Role changes).
    await revokeUserSessions(tx, userId)
    await record(tx, caller, {
      action: 'user.org_role_changed',
      targetType: 'user',
      targetId: userId,
      before: { orgRole: target.orgRole },
      after: { orgRole },
    })
    return { user: toUser({ ...target, orgRole }), changed: true }
  })
  // A former admin keeps only the projects they are a member of: their runs elsewhere end (#134).
  if (changed) await cancelRunsWithoutAccess({ db, orchestrator }, caller, userId, 'org_role_changed')
  return user
}
