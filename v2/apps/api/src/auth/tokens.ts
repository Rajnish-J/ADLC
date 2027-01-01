// Personal access tokens (ADR 0006, Other clients and modes). Only a token's SHA-256 is stored, and the database's
// clock decides every expiry.
import { createHash, randomBytes } from 'node:crypto'
import {
  ACCESS_TOKEN_PREFIX,
  type AccessToken,
  type AccessTokenKind,
  type CreateAccessToken,
  type CreatedAccessToken,
} from '@adlc/contracts'
import { and, desc, eq, gt, isNull, lt, or, sql, type SQL } from 'drizzle-orm'
import { clientOf, recordAudit, type RequestOrigin } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { computerSignInCodes, organizations, personalAccessTokens, users } from '../db/schema.js'
import { notify } from '../notifications/service.js'

/** Who acts, for the audit log. */
export interface Actor extends RequestOrigin {
  userId: string
  orgId: string
}

/** The characters after the prefix that are kept, to tell tokens apart. */
const HINT_LENGTH = ACCESS_TOKEN_PREFIX.length + 4

export const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')

const toAccessToken = (row: typeof personalAccessTokens.$inferSelect): AccessToken => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  hint: row.hint,
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  expiresAt: row.expiresAt?.toISOString() ?? null,
})

/** Audit entries can never be deleted, so they hold neither a token nor its hash. */
async function record(
  db: Pick<Db, 'insert'>,
  actor: Actor,
  action: string,
  tokenId: string,
  after: Record<string, unknown>,
): Promise<void> {
  await recordAudit(db, {
    orgId: actor.orgId,
    actorId: actor.userId,
    action,
    targetType: 'personal_access_token',
    targetId: tokenId,
    after: { ...after, authMethod: actor.authMethod },
    client: clientOf(actor),
  })
}

interface NewToken {
  kind: AccessTokenKind
  name: string
  /** Null for a computer: it stays signed in until somebody ends it. */
  expiresInDays: number | null
}

/** A new token. It is returned here and nowhere else. */
export async function insertAccessToken(
  tx: Pick<Db, 'insert'>,
  actor: Actor,
  { kind, name, expiresInDays }: NewToken,
): Promise<CreatedAccessToken> {
  const token = `${ACCESS_TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  const [row] = await tx
    .insert(personalAccessTokens)
    .values({
      userId: actor.userId,
      kind,
      name,
      tokenHash: hashToken(token),
      hint: token.slice(0, HINT_LENGTH),
      expiresAt: expiresInDays === null ? null : sql`now() + make_interval(days => ${expiresInDays})`,
    })
    .returning()
  const accessToken = toAccessToken(row!)
  const { hint, expiresAt } = accessToken
  await record(tx, actor, 'token.created', accessToken.id, { kind, name, expiresAt })
  // So that the owner notices a token someone else made with their open session (ADR 0006; #135).
  await notify(tx, actor.userId, {
    kind: 'token.created',
    data: { ...(kind === 'computer' ? { tokenKind: kind } : {}), name, hint, expiresAt, client: clientOf(actor) },
  })
  return { token, accessToken }
}

export const createAccessToken = (db: Db, actor: Actor, input: CreateAccessToken) =>
  db.transaction((tx) => insertAccessToken(tx, actor, { kind: 'token', ...input }))

/** The user's tokens that are not revoked. Expired ones stay, so that people see why one stopped working. */
export async function listAccessTokens(db: Db, userId: string): Promise<AccessToken[]> {
  const rows = await db
    .select()
    .from(personalAccessTokens)
    .where(and(eq(personalAccessTokens.userId, userId), isNull(personalAccessTokens.revokedAt)))
    .orderBy(desc(personalAccessTokens.createdAt))
  return rows.map(toAccessToken)
}

/** False when the actor has no such token, or it is already revoked. */
export function revokeAccessToken(db: Db, actor: Actor, tokenId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(personalAccessTokens)
      .set({ revokedAt: sql`now()` })
      .where(
        and(
          eq(personalAccessTokens.id, tokenId),
          eq(personalAccessTokens.userId, actor.userId),
          isNull(personalAccessTokens.revokedAt),
        ),
      )
      .returning()
    if (row) await record(tx, actor, 'token.revoked', row.id, { name: row.name })
    return row !== undefined
  })
}

/**
 * Revokes every token of a user, signs VS Code out on their computers and says how many there were. The caller writes the
 * audit entry.
 */
export async function revokeUserAccessTokens(db: Pick<Db, 'update' | 'delete'>, userId: string): Promise<number> {
  // A yes that no window has used yet would become a token.
  await db.delete(computerSignInCodes).where(eq(computerSignInCodes.userId, userId))
  const rows = await db
    .update(personalAccessTokens)
    .set({ revokedAt: sql`now()` })
    .where(and(eq(personalAccessTokens.userId, userId), isNull(personalAccessTokens.revokedAt)))
    .returning({ id: personalAccessTokens.id })
  return rows.length
}

/** The owner of a token that is neither revoked nor expired, or null. */
async function findLiveToken(db: Pick<Db, 'select'>, isToken: SQL) {
  const [found] = await db
    .select({ tokenId: personalAccessTokens.id, user: users, organization: organizations })
    .from(personalAccessTokens)
    .innerJoin(users, eq(users.id, personalAccessTokens.userId))
    .innerJoin(organizations, eq(organizations.id, users.orgId))
    .where(
      and(
        isToken,
        isNull(personalAccessTokens.revokedAt),
        or(isNull(personalAccessTokens.expiresAt), gt(personalAccessTokens.expiresAt, sql`now()`)),
        isNull(users.deletedAt),
      ),
    )
  return found ?? null
}

/** The same by the token's id, to check it again. Changes nothing. */
export const findAccessToken = (db: Pick<Db, 'select'>, tokenId: string) =>
  findLiveToken(db, eq(personalAccessTokens.id, tokenId))

/** The owner of a usable token, or null. Records that the token was used. */
export async function useAccessToken(db: Db, token: string) {
  const found = await findLiveToken(db, eq(personalAccessTokens.tokenHash, hashToken(token)))
  if (!found) return null
  // Written at most once a minute.
  await db
    .update(personalAccessTokens)
    .set({ lastUsedAt: sql`now()` })
    .where(
      and(
        eq(personalAccessTokens.id, found.tokenId),
        or(
          isNull(personalAccessTokens.lastUsedAt),
          lt(personalAccessTokens.lastUsedAt, sql`now() - interval '1 minute'`),
        ),
      ),
    )
  return found
}
