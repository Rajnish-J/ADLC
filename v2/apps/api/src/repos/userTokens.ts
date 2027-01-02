// Acting as a user on GitHub, which commits and branches need (ADR 0009). Only the refresh token is stored, encrypted.
// Access tokens live in memory. A refresh token works once, so refreshes of one user are serialized by a lock on
// their row, and the new one is saved in the same transaction.
import { GitHubAuthorizationSchema, type GitHubAuthorization, type Me } from '@adlc/contracts'
import { and, eq, ne } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { githubUserTokens, oauthIdentities, users } from '../db/schema.js'
import { describeFailure, HttpError } from '../errors.js'
import type { Caller, Transaction } from '../projects/service.js'
import type { CredentialBinding, CredentialCipher } from './cipher.js'
import type { GitHubClient, OAuthCredentials, UserGrant } from './github.js'

export interface UserAuthSettings {
  client: OAuthCredentials
  /** The web app's callback, which GitHub sends the user back to. */
  redirectUri: string
}

export interface UserTokenDeps {
  db: Db
  github: GitHubClient
  cipher: CredentialCipher | null
  /** Null without GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET. */
  userAuth?: UserAuthSettings | null | undefined
}

type TokenRow = typeof githubUserTokens.$inferSelect

/** A refresh token is bound to the row of its user, the table's key (#136). */
const bindingOf = (userId: string): CredentialBinding => ({ table: 'github_user_tokens', rowId: userId })

const present = (row: TokenRow): GitHubAuthorization =>
  GitHubAuthorizationSchema.parse({
    ...row,
    refreshExpiresAt: row.refreshExpiresAt.toISOString(),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })

export const authorizationRequired = () =>
  new HttpError(
    409,
    'github_authorization_required',
    'Connect your GitHub account to change something in the repository.',
  )

function configured({ cipher, userAuth }: UserTokenDeps) {
  if (!userAuth) {
    throw new HttpError(503, 'github_sign_in_not_configured', 'GitHub sign-in is not configured on the server.')
  }
  if (!cipher) {
    throw new HttpError(503, 'repo_vault_not_configured', 'REPO_CREDENTIAL_KEY is not set on the server.')
  }
  return { cipher, userAuth }
}

/** Whose connection changes, and where they changed it. */
interface Owner {
  userId: string
  orgId: string
  client: NonNullable<Caller['client']>
}
const ownerOf = ({ me, client }: Caller): Owner => ({
  userId: me.user.id,
  orgId: me.organization.id,
  client: client ?? 'web',
})

const audit = (tx: Transaction, { userId, orgId, client }: Owner, action: string, after?: Record<string, unknown>) =>
  recordAudit(tx, {
    orgId,
    actorId: userId,
    client,
    action,
    targetType: 'user',
    targetId: userId,
    ...(after ? { after } : {}),
  })

/** The account has to be the one the user signs in with, when they sign in with GitHub, and nobody else's. */
async function assertOwnAccount(tx: Transaction, userId: string, githubAccountId: string): Promise<void> {
  const [own] = await tx
    .select({ accountId: oauthIdentities.providerAccountId })
    .from(oauthIdentities)
    .where(and(eq(oauthIdentities.provider, 'github'), eq(oauthIdentities.userId, userId)))
  if (own && own.accountId !== githubAccountId) {
    throw new HttpError(409, 'github_account_mismatch', 'Use the GitHub account you sign in with, not another one.')
  }
  const [signsIn] = await tx
    .select({ userId: oauthIdentities.userId })
    .from(oauthIdentities)
    .where(
      and(
        eq(oauthIdentities.provider, 'github'),
        eq(oauthIdentities.providerAccountId, githubAccountId),
        ne(oauthIdentities.userId, userId),
      ),
    )
  const [connected] = await tx
    .select({ userId: githubUserTokens.userId })
    .from(githubUserTokens)
    .where(and(eq(githubUserTokens.githubAccountId, githubAccountId), ne(githubUserTokens.userId, userId)))
  if (signsIn || connected) {
    throw new HttpError(409, 'github_account_in_use', 'That GitHub account belongs to someone else on the platform.')
  }
}

/**
 * Keeps what GitHub gave at a sign-in or when the account was linked, so that the platform can act as the person. Returns
 * the code of what was wrong, or null: neither a sign-in nor a link fails because of it.
 */
export async function connectGitHub(
  deps: UserTokenDeps,
  userId: string,
  githubAccountId: string,
  grant: UserGrant | null,
  via: 'sign_in' | 'link',
): Promise<string | null> {
  const { cipher } = deps
  if (!cipher) return 'repo_vault_not_configured'
  if (!grant) return 'github_tokens_not_expiring'
  try {
    await deps.db.transaction(async (tx) => {
      const [user] = await tx.select({ orgId: users.orgId }).from(users).where(eq(users.id, userId)).for('update')
      const [before] = await tx.select().from(githubUserTokens).where(eq(githubUserTokens.userId, userId))
      await assertOwnAccount(tx, userId, githubAccountId)
      const values = {
        githubAccountId,
        refreshTokenEnc: cipher.encrypt(grant.refreshToken, bindingOf(userId)),
        refreshExpiresAt: grant.refreshExpiresAt,
      }
      await tx
        .insert(githubUserTokens)
        .values({ userId, ...values })
        .onConflictDoUpdate({ target: githubUserTokens.userId, set: { ...values, updatedAt: new Date() } })
      // Each sign-in is recorded anyway. This says since when the platform can act as the person.
      if (!before || via === 'link') {
        await audit(tx, { userId, orgId: user!.orgId, client: 'web' }, 'github.authorized', { via })
      }
    })
  } catch (error) {
    if (error instanceof HttpError) return error.code
    console.error('GitHub was not connected:', describeFailure(error))
    return 'connect_failed'
  }
  deps.github.cacheUserToken(userId, grant)
  return null
}

/** Forgets what the GitHub App gave for the person. */
export async function dropGrant(tx: Transaction, owner: Owner): Promise<void> {
  const removed = await tx.delete(githubUserTokens).where(eq(githubUserTokens.userId, owner.userId)).returning()
  if (removed.length > 0) await audit(tx, owner, 'github.authorization_removed')
}

export async function getGitHubAuthorization(db: Db, me: Me): Promise<GitHubAuthorization | null> {
  const [row] = await db.select().from(githubUserTokens).where(eq(githubUserTokens.userId, me.user.id))
  return row ? present(row) : null
}

/** Forgets the stored token. It does not revoke the grant at GitHub, which the user can do there. */
export async function removeGitHubAuthorization(deps: UserTokenDeps, caller: Caller): Promise<void> {
  await deps.db.transaction((tx) => dropGrant(tx, ownerOf(caller)))
  deps.github.forgetUserToken(caller.me.user.id)
}

/** An access token of the user, refreshed when needed. Throws 409 `github_authorization_required` without one. */
export async function userAccessToken(deps: UserTokenDeps, userId: string): Promise<string> {
  const cached = deps.github.cachedUserToken(userId)
  if (cached) return cached
  const { cipher, userAuth } = configured(deps)
  // The transaction returns null to delete the row and still commit; throwing inside it would roll that back.
  const token = await deps.db.transaction(async (tx) => {
    const ofUser = eq(githubUserTokens.userId, userId)
    const [row] = await tx.select().from(githubUserTokens).where(ofUser).for('update')
    if (!row) return null
    // Another request may have refreshed while this one waited for the lock.
    const refreshed = deps.github.cachedUserToken(userId)
    if (refreshed) return refreshed
    let grant: UserGrant | null = null
    if (row.refreshExpiresAt > new Date()) {
      grant = await deps.github.userGrant(userAuth.client, {
        grant_type: 'refresh_token',
        refresh_token: cipher.decrypt(row.refreshTokenEnc, bindingOf(userId)),
      })
    }
    if (!grant) {
      await tx.delete(githubUserTokens).where(ofUser)
      return null
    }
    // The token is read only to refresh it, and each refresh writes the new one bound to its row: a `v1:` value is
    // replaced here.
    await tx
      .update(githubUserTokens)
      .set({
        refreshTokenEnc: cipher.encrypt(grant.refreshToken, bindingOf(userId)),
        refreshExpiresAt: grant.refreshExpiresAt,
        updatedAt: new Date(),
      })
      .where(ofUser)
    // Cached before the lock is released, so that a waiting request does not refresh again.
    deps.github.cacheUserToken(userId, grant)
    return grant.accessToken
  })
  if (!token) throw authorizationRequired()
  return token
}

/** Calls GitHub with the token of a user. When GitHub does not take it any more, they have to connect again. */
export async function asOwner<T>(github: GitHubClient, userId: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  } catch (error) {
    if (!(error instanceof HttpError) || error.code !== 'token_rejected') throw error
    // Taken back at GitHub. The next call asks for a new one, which then fails too and deletes what is stored.
    github.forgetUserToken(userId)
    throw authorizationRequired()
  }
}
