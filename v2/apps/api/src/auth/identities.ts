// Linking another sign-in account to a signed-in person, and taking one off (ADR 0006, Identities and linking). Both need
// a sign-in from the last minutes, and both give the session a new id.
import {
  normalizeEmail,
  type Identity,
  type LinkErrorCode,
  type OAuthProvider,
  type SignInRequest,
} from '@adlc/contracts'
import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { githubUserTokens, oauthIdentities, users } from '../db/schema.js'
import { notify } from '../notifications/service.js'
import { dropGitHub } from '../repos/userTokens.js'
import { findSession, rotateSession } from './sessions.js'
import { addIdentity, againWhenTaken, hasUsableEmail, lockEmail, type Transaction } from './signIn.js'

/** The rules do not allow it. */
export class LinkRefused extends Error {
  constructor(readonly code: LinkErrorCode) {
    super(code)
    this.name = 'LinkRefused'
  }
}

/** The session that asks. */
export interface Asker {
  sid: string
  userId: string
}

export async function listIdentities(db: Db, userId: string): Promise<Identity[]> {
  const rows = await db
    .select()
    .from(oauthIdentities)
    .where(eq(oauthIdentities.userId, userId))
    .orderBy(asc(oauthIdentities.createdAt))
  return rows.map(({ provider, email, createdAt }) => ({ provider, email, linkedAt: createdAt.toISOString() }))
}

/** Locks the person, so that their accounts stay as they are until the transaction ends, and reads the session. */
async function open(tx: Transaction, { sid, userId }: Asker) {
  await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
  const session = await findSession(tx, sid, userId)
  if (!session) throw new LinkRefused('session_ended')
  return session
}

/** Entries can never be deleted, so they leave out the address. */
const entry = ({ id, orgId }: typeof users.$inferSelect) =>
  ({ orgId, actorId: id, targetType: 'user', targetId: id, client: 'web' }) as const

async function renew(tx: Transaction, sid: string): Promise<string> {
  const sessionId = await rotateSession(tx, sid)
  // Signed out meanwhile. Nothing of this is kept then.
  if (!sessionId) throw new LinkRefused('session_ended')
  return sessionId
}

/** Links the account of a provider. The session keeps its id when the person had that account already. */
export async function linkAccount(
  db: Db,
  asker: Asker,
  request: SignInRequest,
): Promise<{ outcome: 'linked' | 'known'; sessionId: string | null }> {
  if (!hasUsableEmail(request)) throw new LinkRefused('email_unverified')
  const claims = { ...request, email: normalizeEmail(request.email) }
  const { provider, providerAccountId, email } = claims
  return againWhenTaken(() =>
    db.transaction(async (tx) => {
      // In the order of a sign-in, so that the two cannot wait for each other.
      await lockEmail(tx, email)
      const { user, recentSignIn } = await open(tx, asker)
      const isAccount = and(
        eq(oauthIdentities.provider, provider),
        eq(oauthIdentities.providerAccountId, providerAccountId),
      )
      const [known] = await tx.select().from(oauthIdentities).where(isAccount)
      // An account is never moved to another person.
      if (known && known.userId !== user.id) throw new LinkRefused('account_in_use')
      if (known) {
        if (known.email !== email) await tx.update(oauthIdentities).set({ email }).where(isAccount)
        return { outcome: 'known' as const, sessionId: null }
      }
      const [other] = await tx
        .select({ email: oauthIdentities.email })
        .from(oauthIdentities)
        .where(and(eq(oauthIdentities.provider, provider), eq(oauthIdentities.userId, user.id)))
      if (other) throw new LinkRefused('other_account_linked')
      const [holder] = await tx
        .select({ id: users.id })
        .from(users)
        .where(and(eq(users.email, email), ne(users.id, user.id), isNull(users.deletedAt)))
      if (holder) throw new LinkRefused('email_in_use')
      if (provider === 'github') {
        // One person is one account at GitHub, for signing in and for commits.
        const [token] = await tx
          .select({ accountId: githubUserTokens.githubAccountId })
          .from(githubUserTokens)
          .where(and(eq(githubUserTokens.userId, user.id), eq(githubUserTokens.kind, 'pat')))
        if (token && token.accountId !== providerAccountId) throw new LinkRefused('github_token_of_another_account')
      }
      if (!recentSignIn) throw new LinkRefused('recent_sign_in_required')
      await addIdentity(tx, user.id, claims)
      await recordAudit(tx, { ...entry(user), action: 'identity.linked', after: { provider, automatic: false } })
      await notify(tx, user.id, { kind: 'identity.linked', data: { provider } })
      return { outcome: 'linked' as const, sessionId: await renew(tx, asker.sid) }
    }),
  )
}

/** Takes the account of a provider off. Returns the new id of the session. One way to sign in always stays. */
export function unlinkAccount(db: Db, asker: Asker, provider: OAuthProvider): Promise<string> {
  return db.transaction(async (tx) => {
    const { user, recentSignIn } = await open(tx, asker)
    const identities = await tx
      .select({ provider: oauthIdentities.provider })
      .from(oauthIdentities)
      .where(eq(oauthIdentities.userId, user.id))
    if (!identities.some((identity) => identity.provider === provider)) throw new LinkRefused('not_linked')
    if (identities.length < 2) throw new LinkRefused('last_account')
    if (!recentSignIn) throw new LinkRefused('recent_sign_in_required')
    await tx
      .delete(oauthIdentities)
      .where(and(eq(oauthIdentities.provider, provider), eq(oauthIdentities.userId, user.id)))
    await recordAudit(tx, { ...entry(user), action: 'identity.unlinked', after: { provider } })
    // The platform acted on GitHub as that account. A token the person saved has nothing to do with the sign-in.
    if (provider === 'github') await dropGitHub(tx, { userId: user.id, orgId: user.orgId, client: 'web' }, 'app')
    await notify(tx, user.id, { kind: 'identity.unlinked', data: { provider } })
    return renew(tx, asker.sid)
  })
}
