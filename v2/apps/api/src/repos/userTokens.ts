// Acting as a user on GitHub, which commits and branches need (ADR 0009). Only the refresh token is stored, encrypted.
// Access tokens live in memory. A refresh token works once, so refreshes of one user are serialized by a lock on
// their row, and the new one is saved in the same transaction.
import {
  AuthorizeGitHubInputSchema,
  GitHubAuthorizationSchema,
  type GitHubAuthorization,
  type Me,
} from '@adlc/contracts'
import { and, eq, ne } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { githubUserTokens, oauthIdentities, users } from '../db/schema.js'
import { forbidden, HttpError, parse } from '../errors.js'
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

/** Finishes the flow the web app started: keeps the user's refresh token. Only a signed-in browser may do this. */
export async function authorizeGitHub(
  deps: UserTokenDeps,
  caller: Caller,
  data: unknown,
): Promise<GitHubAuthorization> {
  if (caller.authMethod !== 'session') throw forbidden('Connect GitHub from the web app.')
  const { code, codeVerifier } = parse(AuthorizeGitHubInputSchema, data)
  const { cipher, userAuth } = configured(deps)
  const grant = await deps.github.userGrant(userAuth.client, {
    code,
    code_verifier: codeVerifier,
    redirect_uri: userAuth.redirectUri,
  })
  if (!grant) throw new HttpError(422, 'github_code_rejected', 'GitHub did not accept the sign-in. Try again.')
  const { id: githubAccountId } = await deps.github.user(grant.accessToken)
  const owner = ownerOf(caller)
  const row = await deps.db.transaction(async (tx) => {
    const row = await keepGrant(tx, cipher, owner.userId, githubAccountId, grant)
    await audit(tx, owner, 'github.authorized')
    return row
  })
  deps.github.cacheUserToken(owner.userId, grant)
  return present(row)
}

async function keepGrant(
  tx: Transaction,
  cipher: CredentialCipher,
  userId: string,
  githubAccountId: string,
  grant: UserGrant,
): Promise<TokenRow> {
  await assertOwnAccount(tx, userId, githubAccountId)
  const values = {
    githubAccountId,
    refreshTokenEnc: cipher.encrypt(grant.refreshToken, bindingOf(userId)),
    refreshExpiresAt: grant.refreshExpiresAt,
  }
  const [row] = await tx
    .insert(githubUserTokens)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: githubUserTokens.userId, set: { ...values, updatedAt: new Date() } })
    .returning()
  return row!
}

/**
 * Keeps what GitHub gave at a sign-in, so that the person does not have to connect the same account again. Without a
 * vault nothing is kept.
 */
export async function connectAtSignIn(
  deps: UserTokenDeps,
  userId: string,
  githubAccountId: string,
  grant: UserGrant,
): Promise<void> {
  const { cipher } = deps
  if (!cipher) return
  await deps.db.transaction(async (tx) => {
    const [user] = await tx.select({ orgId: users.orgId }).from(users).where(eq(users.id, userId)).for('update')
    const [before] = await tx
      .select({ userId: githubUserTokens.userId })
      .from(githubUserTokens)
      .where(eq(githubUserTokens.userId, userId))
    await keepGrant(tx, cipher, userId, githubAccountId, grant)
    // The sign-in itself is recorded each time. This says when the platform could act as the person from.
    if (!before) await audit(tx, { userId, orgId: user!.orgId, client: 'web' }, 'github.authorized', { via: 'sign_in' })
  })
  deps.github.cacheUserToken(userId, grant)
}

export async function getGitHubAuthorization(db: Db, me: Me): Promise<GitHubAuthorization | null> {
  const [row] = await db.select().from(githubUserTokens).where(eq(githubUserTokens.userId, me.user.id))
  return row ? present(row) : null
}

/** Forgets the stored token. It does not revoke the grant at GitHub, which the user can do there. */
export async function removeGitHubAuthorization(deps: UserTokenDeps, caller: Caller): Promise<void> {
  const userId = caller.me.user.id
  await deps.db.transaction(async (tx) => {
    const removed = await tx.delete(githubUserTokens).where(eq(githubUserTokens.userId, userId)).returning()
    if (removed.length > 0) await audit(tx, ownerOf(caller), 'github.authorization_removed')
  })
  deps.github.forgetUserToken(userId)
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
