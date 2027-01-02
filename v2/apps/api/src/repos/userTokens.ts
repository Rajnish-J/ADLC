// Acting as a user on GitHub, which commits and branches need (ADR 0009). A person has one way for it, stored encrypted:
// the refresh token of the GitHub App, or a personal access token of theirs, which stays until they remove it.
// Access tokens of the app live in memory. A refresh token works once, so refreshes of one user are serialized by a lock on
// their row, and the new one is saved in the same transaction.
import {
  GitHubAuthorizationSchema,
  SaveGitHubTokenInputSchema,
  type GitHubAuthorization,
  type Me,
} from '@adlc/contracts'
import { and, eq, ne, sql } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { githubUserTokens, oauthIdentities, users } from '../db/schema.js'
import type { EventBus } from '../events/bus.js'
import { describeFailure, HttpError, parse } from '../errors.js'
import { notify } from '../notifications/service.js'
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
  /** Tells the person in every place they have open. */
  bus?: EventBus | undefined
  /** Null without GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET. */
  userAuth?: UserAuthSettings | null | undefined
}

type TokenRow = typeof githubUserTokens.$inferSelect

/** What is stored is bound to the row of its user, the table's key (#136). */
const bindingOf = (userId: string): CredentialBinding => ({ table: 'github_user_tokens', rowId: userId })

const present = (row: TokenRow): GitHubAuthorization =>
  GitHubAuthorizationSchema.parse({
    ...row,
    hint: row.tokenHint,
    expiresAt: (row.kind === 'app' ? row.refreshExpiresAt : row.tokenExpiresAt)?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })

export const authorizationRequired = () =>
  new HttpError(
    409,
    'github_authorization_required',
    'Connect your GitHub account to change something in the repository.',
  )

function requireVault(cipher: CredentialCipher | null): CredentialCipher {
  if (cipher) return cipher
  throw new HttpError(503, 'repo_vault_not_configured', 'REPO_CREDENTIAL_KEY is not set on the server.')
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
  // Of two people who connect one account at the same time, the second sees the first.
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`github-account:${githubAccountId}`}, 0))`)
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
  { id: githubAccountId, login }: { id: string; login: string },
  grant: UserGrant | null,
  via: 'sign_in' | 'link',
): Promise<string | null> {
  const { cipher } = deps
  if (!cipher) return 'repo_vault_not_configured'
  if (!grant) return 'github_tokens_not_expiring'
  try {
    const isKept = await deps.db.transaction(async (tx) => {
      const [user] = await tx.select({ orgId: users.orgId }).from(users).where(eq(users.id, userId)).for('update')
      const [before] = await tx.select().from(githubUserTokens).where(eq(githubUserTokens.userId, userId))
      await assertOwnAccount(tx, userId, githubAccountId)
      // The person chose the token, and only they take it away.
      if (before?.kind === 'pat') return false
      const values = {
        githubAccountId,
        login,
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
      return true
    })
    if (isKept) {
      deps.github.cacheUserToken(userId, grant)
      deps.bus?.accountChanged(userId)
    }
    return null
  } catch (error) {
    if (error instanceof HttpError) return error.code
    console.error('GitHub was not connected:', describeFailure(error))
    return 'connect_failed'
  }
}

/**
 * Keeps a personal access token of the caller, in place of what there was. It is for repositories only: it never signs
 * anybody in. GitHub says whose it is before it is kept.
 */
export async function saveGitHubToken(
  deps: UserTokenDeps,
  caller: Caller,
  data: unknown,
): Promise<GitHubAuthorization> {
  const { token } = parse(
    SaveGitHubTokenInputSchema,
    data,
    'Paste the whole fine-grained personal access token. It starts with github_pat_.',
  )
  const cipher = requireVault(deps.cipher)
  const { id: githubAccountId, login, expiresAt } = await deps.github.checkPersonalToken(token)
  const owner = ownerOf(caller)
  const { userId, client } = owner
  const row = await deps.db.transaction(async (tx) => {
    await tx.select({ id: users.id }).from(users).where(eq(users.id, userId)).for('update')
    await assertOwnAccount(tx, userId, githubAccountId)
    const values = {
      githubAccountId,
      kind: 'pat' as const,
      login,
      refreshTokenEnc: null,
      refreshExpiresAt: null,
      tokenEnc: cipher.encrypt(token, bindingOf(userId)),
      tokenHint: token.slice(-4),
      tokenExpiresAt: expiresAt,
    }
    const now = new Date()
    const [row] = await tx
      .insert(githubUserTokens)
      .values({ userId, ...values })
      .onConflictDoUpdate({ target: githubUserTokens.userId, set: { ...values, createdAt: now, updatedAt: now } })
      .returning()
    await audit(tx, owner, 'github.token_saved', { login, expiresAt: expiresAt?.toISOString() ?? null })
    // The person learns of it, in case it was not them: commits of theirs are made with it.
    await notify(tx, userId, { kind: 'github.token_saved', data: { login, hint: values.tokenHint, client } })
    return row!
  })
  // What the app gave before is not used any more.
  deps.github.forgetUserToken(userId)
  deps.bus?.accountChanged(userId)
  return present(row)
}

/** Forgets how the platform acts as the person. With `kind`, only when it is that one. */
export async function dropGitHub(tx: Transaction, owner: Owner, kind?: TokenRow['kind']): Promise<void> {
  const removed = await tx
    .delete(githubUserTokens)
    .where(and(eq(githubUserTokens.userId, owner.userId), kind && eq(githubUserTokens.kind, kind)))
    .returning()
  if (removed[0]) await audit(tx, owner, 'github.authorization_removed', { kind: removed[0].kind })
}

export async function getGitHubAuthorization(db: Db, me: Me): Promise<GitHubAuthorization | null> {
  const [row] = await db.select().from(githubUserTokens).where(eq(githubUserTokens.userId, me.user.id))
  return row ? present(row) : null
}

/** Forgets what is stored. It does not revoke the grant or the token at GitHub, which the user can do there. */
export async function removeGitHubAuthorization(deps: UserTokenDeps, caller: Caller): Promise<void> {
  await deps.db.transaction((tx) => dropGitHub(tx, ownerOf(caller)))
  deps.github.forgetUserToken(caller.me.user.id)
  deps.bus?.accountChanged(caller.me.user.id)
}

/** What acts as the user on GitHub: their own token, or one of the app, refreshed when needed. Throws 409 `github_authorization_required` without one. */
export async function userAccessToken(deps: UserTokenDeps, userId: string): Promise<string> {
  const cached = deps.github.cachedUserToken(userId)
  if (cached) return cached
  const { userAuth } = deps
  // The transaction returns null to delete the row and still commit; throwing inside it would roll that back.
  const token = await deps.db.transaction(async (tx) => {
    const ofUser = eq(githubUserTokens.userId, userId)
    const [row] = await tx.select().from(githubUserTokens).where(ofUser).for('update')
    if (!row) return null
    const cipher = requireVault(deps.cipher)
    if (row.kind === 'pat') {
      // One that is over stays, so that the person sees why they have to connect again.
      if (row.tokenExpiresAt && row.tokenExpiresAt <= new Date()) throw authorizationRequired()
      return cipher.decrypt(row.tokenEnc!, bindingOf(userId))
    }
    if (!userAuth) {
      throw new HttpError(503, 'github_sign_in_not_configured', 'GitHub sign-in is not configured on the server.')
    }
    // Another request may have refreshed while this one waited for the lock.
    const refreshed = deps.github.cachedUserToken(userId)
    if (refreshed) return refreshed
    let grant: UserGrant | null = null
    if (row.refreshExpiresAt! > new Date()) {
      grant = await deps.github.userGrant(userAuth.client, {
        grant_type: 'refresh_token',
        refresh_token: cipher.decrypt(row.refreshTokenEnc!, bindingOf(userId)),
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
  if (!token) {
    deps.bus?.accountChanged(userId)
    throw authorizationRequired()
  }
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
