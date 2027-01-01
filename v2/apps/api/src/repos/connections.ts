// Git connections: how an organization reaches one GitHub owner, through an installation of the platform's GitHub App
// or a fine-grained token. A credential is checked with GitHub before it is saved, and a token is stored encrypted.
import {
  actorFor,
  CreateGitConnectionInputSchema,
  type CreateGitConnectionInput,
  GitConnectionSchema,
  type GitConnection,
} from '@adlc/contracts'
import { randomUUID } from 'node:crypto'
import { and, asc, eq, gt, isNull, or, sql } from 'drizzle-orm'
import { clientOf, recordAudit } from '../audit/record.js'
import { assertCan } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { gitConnections, projectRepositories, projects } from '../db/schema.js'
import { HttpError, notFound, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { needsRewrite, type CredentialBinding, type CredentialCipher } from './cipher.js'
import type { GitHubClient, ReadRight } from './github.js'

export interface ProviderDeps {
  db: Db
  github: GitHubClient
  /** Null without REPO_CREDENTIAL_KEY: tokens can then be neither saved nor used. */
  cipher: CredentialCipher | null
}

export type ConnectionRow = typeof gitConnections.$inferSelect
type ConnectionValues = typeof gitConnections.$inferInsert

/** The row a token is bound to. The id is made before the insert, so that the token can name it (#136). */
const bindingOf = (rowId: string): CredentialBinding => ({ table: 'git_connections', rowId })

/** What may leave the API: never the credential, not even encrypted. */
function present(row: ConnectionRow): GitConnection {
  // The schema drops what the contract does not name, the credential among it.
  return GitConnectionSchema.parse({
    ...row,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    verifiedAt: row.verifiedAt.toISOString(),
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

function requireCipher(cipher: CredentialCipher | null): CredentialCipher {
  if (cipher) return cipher
  throw new HttpError(503, 'repo_vault_not_configured', 'REPO_CREDENTIAL_KEY is not set on the server.')
}

/** Asks GitHub about the credential first, so that nothing is saved that does not work. */
async function verify({ github, cipher }: ProviderDeps, input: CreateGitConnectionInput, rowId: string) {
  if (input.kind === 'pat') {
    const vault = requireCipher(cipher)
    const { account, accountType, expiresAt } = await github.checkToken(input.token, input.owner)
    return {
      id: rowId,
      kind: input.kind,
      owner: input.owner,
      name: input.name,
      account,
      accountType,
      expiresAt,
      credentialEnc: vault.encrypt(input.token, bindingOf(rowId)),
      credentialHint: input.token.slice(-4),
    }
  }
  const installation = await github.getInstallation(input.installationId)
  if (installation.suspended) {
    throw new HttpError(422, 'installation_suspended', 'The installation of the GitHub App is suspended.')
  }
  const { owner, accountType, repositorySelection } = installation
  return {
    id: rowId,
    kind: input.kind,
    owner,
    name: input.name ?? owner,
    account: owner,
    accountType,
    repositorySelection,
    installationId: input.installationId,
  }
}

/** Org admins only. */
export async function createGitConnection(
  deps: ProviderDeps,
  { me, ...origin }: Caller,
  data: unknown,
): Promise<GitConnection> {
  assertCan(actorFor(me.user), 'org.manage')
  const input = parse(CreateGitConnectionInputSchema, data)
  const values: Omit<ConnectionValues, 'orgId'> = await verify(deps, input, randomUUID())
  return deps.db.transaction(async (tx) => {
    const [row] = await tx
      .insert(gitConnections)
      .values({ ...values, orgId: me.organization.id, createdById: me.user.id })
      .onConflictDoNothing()
      .returning()
    if (!row) throw new HttpError(409, 'connection_exists', 'This installation is already connected.')
    await recordAudit(tx, {
      orgId: me.organization.id,
      actorId: me.user.id,
      client: clientOf(origin),
      action: 'git_connection.created',
      targetType: 'git_connection',
      targetId: row.id,
      after: { kind: row.kind, owner: row.owner, name: row.name, authMethod: origin.authMethod },
    })
    return present(row)
  })
}

/**
 * What the connection route creates: a token connection only. An installation id cannot be accepted from a person yet,
 * because nothing proves that the installation is theirs, and it would give them another owner's private code.
 */
export async function createTokenConnection(deps: ProviderDeps, caller: Caller, data: unknown): Promise<GitConnection> {
  assertCan(actorFor(caller.me.user), 'org.manage')
  const input = parse(CreateGitConnectionInputSchema, data)
  if (input.kind !== 'pat') {
    throw new HttpError(422, 'installation_not_supported', 'Connect with a fine-grained personal access token.')
  }
  return createGitConnection(deps, caller, input)
}

/** Every connection of the organization, without credentials. Org admins only. */
export async function listGitConnections(db: Db, me: Caller['me']): Promise<GitConnection[]> {
  assertCan(actorFor(me.user), 'org.manage')
  const rows = await db
    .select()
    .from(gitConnections)
    .where(eq(gitConnections.orgId, me.organization.id))
    .orderBy(asc(gitConnections.owner), asc(gitConnections.createdAt))
  return rows.map(present)
}

/** Removes a connection and its stored token. Repositories that used it fall back to another one. Org admins only. */
export async function deleteGitConnection(db: Db, { me, ...origin }: Caller, id: string): Promise<void> {
  assertCan(actorFor(me.user), 'org.manage')
  await db.transaction(async (tx) => {
    // Anything but a uuid would make the database fail.
    const [row] = GitConnectionSchema.shape.id.safeParse(id).success
      ? await tx
          .delete(gitConnections)
          .where(and(eq(gitConnections.id, id), eq(gitConnections.orgId, me.organization.id)))
          .returning()
      : []
    if (!row) throw notFound('There is no such connection.')
    await recordAudit(tx, {
      orgId: me.organization.id,
      actorId: me.user.id,
      client: clientOf(origin),
      action: 'git_connection.deleted',
      targetType: 'git_connection',
      targetId: row.id,
      before: { kind: row.kind, owner: row.owner, name: row.name, authMethod: origin.authMethod },
    })
  })
}

/**
 * The connection a repository uses: the one it was linked with, otherwise a working one for its owner, an installation
 * before a token. Null when there is none, which is enough for a public repository.
 */
async function pickConnection(db: Db, repository: { projectId: string; owner: string; connectionId: string | null }) {
  const [project] = await db
    .select({ orgId: projects.orgId })
    .from(projects)
    .where(eq(projects.id, repository.projectId))
  if (!project) return null
  const usable = await db
    .select()
    .from(gitConnections)
    .where(
      and(
        eq(gitConnections.orgId, project.orgId),
        eq(sql`lower(${gitConnections.owner})`, repository.owner.toLowerCase()),
        isNull(gitConnections.revokedAt),
        or(isNull(gitConnections.expiresAt), gt(gitConnections.expiresAt, new Date())),
      ),
    )
    .orderBy(gitConnections.kind, gitConnections.createdAt)
  return usable.find((row) => row.id === repository.connectionId) ?? usable[0] ?? null
}

/** An installation GitHub no longer knows is marked, so that the next sync tries another connection. */
export async function markRevoked(db: Db, row: ConnectionRow): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .update(gitConnections)
      .set({ revokedAt: new Date(), updatedAt: new Date() })
      .where(eq(gitConnections.id, row.id))
    await recordAudit(tx, {
      orgId: row.orgId,
      actorId: null,
      client: 'api',
      action: 'git_connection.revoked',
      targetType: 'git_connection',
      targetId: row.id,
      after: { owner: row.owner },
    })
  })
}

/** How the platform reads a repository. Null: without an account. */
export async function connectionKind(
  db: Db,
  repository: typeof projectRepositories.$inferSelect,
): Promise<GitConnection['kind'] | null> {
  return (await pickConnection(db, repository))?.kind ?? null
}

/** The connections of an organization that work now. */
export const usableConnections = (db: Db, orgId: string): Promise<ConnectionRow[]> =>
  db
    .select()
    .from(gitConnections)
    .where(
      and(
        eq(gitConnections.orgId, orgId),
        isNull(gitConnections.revokedAt),
        or(isNull(gitConnections.expiresAt), gt(gitConnections.expiresAt, new Date())),
      ),
    )
    .orderBy(gitConnections.kind, gitConnections.createdAt)

/**
 * The token git reads a repository with, or null for an anonymous read. It is never stored or logged.
 * @param right For what is not a file: CI, deployments or pull requests.
 */
export async function repositoryToken(
  deps: ProviderDeps,
  repository: typeof projectRepositories.$inferSelect,
  right?: ReadRight,
): Promise<string | null> {
  const connection = await pickConnection(deps.db, repository)
  return connection && connectionToken(deps, connection, right)
}

/** The token of one connection. It is never stored or logged. */
export async function connectionToken(
  { db, github, cipher }: ProviderDeps,
  connection: ConnectionRow,
  right?: ReadRight,
): Promise<string> {
  let token: string
  let rewritten: string | undefined
  if (connection.kind === 'pat') {
    const vault = requireCipher(cipher)
    // A value copied here from another row does not decrypt (#136).
    token = vault.decrypt(connection.credentialEnc!, bindingOf(connection.id))
    // An old value without a binding is written again with one.
    if (needsRewrite(connection.credentialEnc!)) rewritten = vault.encrypt(token, bindingOf(connection.id))
  } else {
    try {
      const id = connection.installationId!
      token = await (right ? github.readToken(id, right) : github.installationToken(id))
    } catch (error) {
      if (error instanceof HttpError && error.code === 'installation_not_found') await markRevoked(db, connection)
      throw error
    }
  }
  await db
    .update(gitConnections)
    .set({ lastUsedAt: new Date(), ...(rewritten ? { credentialEnc: rewritten } : {}) })
    .where(eq(gitConnections.id, connection.id))
  return token
}
