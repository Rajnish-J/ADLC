// Git connections: how an organization reaches one GitHub owner, through an installation of the platform's GitHub App
// or a fine-grained token. A credential is checked with GitHub before it is saved, and a token is stored encrypted.
import {
  actorFor,
  CreateGitConnectionInputSchema,
  type CreateGitConnectionInput,
  GitConnectionSchema,
  type GitConnection,
} from '@adlc/contracts'
import { and, eq, gt, isNull, or, sql } from 'drizzle-orm'
import { clientOf, recordAudit } from '../audit/record.js'
import { assertCan } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { gitConnections, projectRepositories, projects } from '../db/schema.js'
import { HttpError, parse } from '../errors.js'
import type { Caller } from '../projects/service.js'
import type { CredentialCipher } from './cipher.js'
import type { GitHubClient } from './github.js'

export interface ProviderDeps {
  db: Db
  github: GitHubClient
  /** Null without REPO_CREDENTIAL_KEY: tokens can then be neither saved nor used. */
  cipher: CredentialCipher | null
}

type ConnectionRow = typeof gitConnections.$inferSelect
type ConnectionValues = typeof gitConnections.$inferInsert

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
async function verify({ github, cipher }: ProviderDeps, input: CreateGitConnectionInput) {
  if (input.kind === 'pat') {
    const vault = requireCipher(cipher)
    const { account, accountType, expiresAt } = await github.checkToken(input.token, input.owner)
    return {
      kind: input.kind,
      owner: input.owner,
      name: input.name,
      account,
      accountType,
      expiresAt,
      credentialEnc: vault.encrypt(input.token),
      credentialHint: input.token.slice(-4),
    }
  }
  const installation = await github.getInstallation(input.installationId)
  if (installation.suspended) {
    throw new HttpError(422, 'installation_suspended', 'The installation of the GitHub App is suspended.')
  }
  const { owner, accountType, repositorySelection } = installation
  return {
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
  const values: Omit<ConnectionValues, 'orgId'> = await verify(deps, input)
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
async function markRevoked(db: Db, row: ConnectionRow): Promise<void> {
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

/** The token git reads a repository with, or null for an anonymous read. It is never stored or logged. */
export async function repositoryToken(
  { db, github, cipher }: ProviderDeps,
  repository: typeof projectRepositories.$inferSelect,
): Promise<string | null> {
  const connection = await pickConnection(db, repository)
  if (!connection) return null
  let token: string
  if (connection.kind === 'pat') {
    token = requireCipher(cipher).decrypt(connection.credentialEnc!)
  } else {
    try {
      token = await github.installationToken(connection.installationId!)
    } catch (error) {
      if (error instanceof HttpError && error.code === 'installation_not_found') await markRevoked(db, connection)
      throw error
    }
  }
  await db.update(gitConnections).set({ lastUsedAt: new Date() }).where(eq(gitConnections.id, connection.id))
  return token
}
