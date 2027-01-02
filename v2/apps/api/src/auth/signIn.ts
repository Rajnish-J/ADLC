// Finds, links or creates the user behind a verified provider account (ADR 0006, Identities and linking).
import {
  emailDomain,
  normalizeEmail,
  type OrgRole,
  type SignInErrorCode,
  type SignInRequest,
  type SignInResult,
} from '@adlc/contracts'
import { and, eq, gt, isNull, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { invitations, oauthIdentities, organizationEmailDomains, users } from '../db/schema.js'
import { notify } from '../notifications/service.js'

export type Transaction = Parameters<Parameters<Db['transaction']>[0]>[0]
type User = typeof users.$inferSelect

/** GitHub's private addresses. Nobody receives mail there, so they never match or create a user. */
const NOREPLY_DOMAIN = 'users.noreply.github.com'
const UNIQUE_VIOLATION = '23505'

/** A sign-in the rules refuse. */
export class SignInRefused extends Error {
  constructor(readonly code: SignInErrorCode) {
    super(code)
    this.name = 'SignInRefused'
  }
}

export async function signIn(db: Db, request: SignInRequest): Promise<SignInResult> {
  const claims = { ...request, email: normalizeEmail(request.email) }
  if (!hasUsableEmail(claims)) throw new SignInRefused('email_unverified')
  return againWhenTaken(() => db.transaction((tx) => resolveUser(tx, claims)))
}

/** Another sign-in can add the same row first. The second attempt sees it. */
export async function againWhenTaken<T>(attempt: () => Promise<T>): Promise<T> {
  try {
    return await attempt()
  } catch (error) {
    if (!isUniqueViolation(error)) throw error
    return await attempt()
  }
}

/** Whether the provider gave an address that somebody reads. */
export const hasUsableEmail = ({ emailVerified, email }: SignInRequest): boolean =>
  emailVerified && emailDomain(normalizeEmail(email)) !== NOREPLY_DOMAIN

/** Until the transaction ends, nobody else signs in for the first time with this address, or links it. */
export const lockEmail = (tx: Transaction, email: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`sign-in:${email}`}, 0))`)

function isUniqueViolation(error: unknown): boolean {
  const cause = error instanceof Error ? error.cause : undefined
  return typeof cause === 'object' && cause !== null && 'code' in cause && cause.code === UNIQUE_VIOLATION
}

async function resolveUser(tx: Transaction, claims: SignInRequest): Promise<SignInResult> {
  await lockEmail(tx, claims.email)

  const isIdentity = and(
    eq(oauthIdentities.provider, claims.provider),
    eq(oauthIdentities.providerAccountId, claims.providerAccountId),
  )
  const [known] = await tx
    .select({ user: users, email: oauthIdentities.email })
    .from(oauthIdentities)
    .innerJoin(users, eq(users.id, oauthIdentities.userId))
    .where(isIdentity)
  if (known) {
    if (known.user.deletedAt) throw new SignInRefused('signup_not_allowed')
    if (known.email !== claims.email) await tx.update(oauthIdentities).set({ email: claims.email }).where(isIdentity)
    return { userId: known.user.id, outcome: 'returning' }
  }

  // The lock keeps the user's identities as they are until this ends.
  const [sameEmail] = await tx.select().from(users).where(eq(users.email, claims.email)).for('update')
  if (sameEmail) {
    await linkIdentity(tx, sameEmail, claims)
    return { userId: sameEmail.id, outcome: 'linked' }
  }
  return { userId: await createUser(tx, claims), outcome: 'created' }
}

/** Whether the provider itself runs the mailbox. GitHub never does: it does not check an address again. */
function isAuthoritative({ provider, email, hostedDomain }: SignInRequest): boolean {
  if (provider !== 'google') return false
  const domain = emailDomain(email)
  return domain === 'gmail.com' || (hostedDomain !== null && normalizeEmail(hostedDomain) === domain)
}

async function linkIdentity(tx: Transaction, user: User, claims: SignInRequest): Promise<void> {
  const identities = await tx.select().from(oauthIdentities).where(eq(oauthIdentities.userId, user.id))
  const allowed =
    user.deletedAt === null &&
    isAuthoritative(claims) &&
    identities.some((identity) => identity.email === claims.email) &&
    !identities.some((identity) => identity.provider === claims.provider)
  if (!allowed) throw new SignInRefused('account_exists')
  await addIdentity(tx, user.id, claims)
  await record(tx, user, 'identity.linked', { provider: claims.provider, automatic: true })
  // The person learns of it in the app, in case it was not them (ADR 0006; #135).
  await notify(tx, user.id, { kind: 'identity.linked', data: { provider: claims.provider } })
}

async function createUser(tx: Transaction, claims: SignInRequest): Promise<string> {
  const place = (await acceptInvitation(tx, claims.email)) ?? (await findByDomain(tx, claims.email))
  if (!place) throw new SignInRefused('signup_not_allowed')
  const { via, ...membership } = place
  const [user] = await tx
    .insert(users)
    .values({
      ...membership,
      email: claims.email,
      displayName: claims.displayName ?? claims.email.slice(0, claims.email.lastIndexOf('@')),
      avatarUrl: claims.avatarUrl,
    })
    .returning()
  await addIdentity(tx, user!.id, claims)
  await record(tx, user!, 'user.created', { provider: claims.provider, orgRole: user!.orgRole, via })
  return user!.id
}

interface Place {
  orgId: string
  orgRole: OrgRole
  via: 'invitation' | 'domain'
}

async function acceptInvitation(tx: Transaction, email: string): Promise<Place | null> {
  const [invitation] = await tx
    .update(invitations)
    .set({ acceptedAt: sql`now()` })
    .where(and(eq(invitations.email, email), isNull(invitations.acceptedAt), gt(invitations.expiresAt, sql`now()`)))
    .returning()
  return invitation ? { orgId: invitation.orgId, orgRole: invitation.orgRole, via: 'invitation' } : null
}

async function findByDomain(tx: Transaction, email: string): Promise<Place | null> {
  const [row] = await tx
    .select()
    .from(organizationEmailDomains)
    .where(eq(organizationEmailDomains.domain, emailDomain(email)))
  return row ? { orgId: row.orgId, orgRole: 'member', via: 'domain' } : null
}

export async function addIdentity(tx: Transaction, userId: string, claims: SignInRequest): Promise<void> {
  const { provider, providerAccountId, email } = claims
  await tx.insert(oauthIdentities).values({ provider, providerAccountId, email, userId })
}

/** Entries can never be deleted, so they leave out the email. */
async function record(tx: Transaction, user: User, action: string, after: Record<string, unknown>): Promise<void> {
  const target = { targetType: 'user', targetId: user.id }
  await recordAudit(tx, { orgId: user.orgId, actorId: user.id, action, ...target, after, client: 'web' })
}
