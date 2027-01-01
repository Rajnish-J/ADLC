// The MCP servers of an organization (ADR 0017): which there are, changing and testing them. Everyone in the organization
// may see them, and only organization admins may change them. Credentials are encrypted, and never leave the API.
import {
  actorFor,
  McpServerSchema,
  type CreateMcpServerInputSchema,
  type McpServer,
  type McpServerList,
  type McpTool,
  type McpTrial,
  type UpdateMcpServerInputSchema,
} from '@adlc/contracts'
import { redactSecrets } from '@adlc/core'
import { randomUUID } from 'node:crypto'
import { and, asc, eq, isNull, ne } from 'drizzle-orm'
import type { z } from 'zod'
import { clientOf, recordAudit } from '../audit/record.js'
import { assertCan } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { mcpServers } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import { AddressRefused, checkAddress } from '../net/addresses.js'
import type { Caller } from '../projects/service.js'
import type { CredentialCipher } from '../repos/cipher.js'
import { mcpBinding, McpProblem, type McpConnections, type McpServerRow } from './connections.js'
import { modelNames, slugOf } from '@adlc/code/mcp-tools'

export interface McpDeps {
  db: Db
  connections: McpConnections
  /** Null without REPO_CREDENTIAL_KEY: no credential can then be stored or used. */
  cipher: CredentialCipher | null
  /** For tests, which have their server on this computer. */
  allowPrivate: boolean
}

type CreateInput = z.output<typeof CreateMcpServerInputSchema>
type UpdateInput = z.output<typeof UpdateMcpServerInputSchema>
type Credentials = NonNullable<UpdateInput['credentials']>
type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** The tools that the last test found, as a model and a person see them. */
export function foundToolsOf({ slug, foundTools }: Pick<McpServerRow, 'slug' | 'foundTools'>): McpTool[] {
  const names = modelNames(
    slug,
    foundTools.map(({ name }) => name),
  )
  return foundTools.map(({ name, title, description, readOnly, isNew = false }) => ({
    name: names.get(name)!,
    tool: name,
    label: title ?? name,
    description,
    readOnly,
    isNew,
  }))
}

/** What may leave the API: never a credential, not even encrypted. */
function present(row: McpServerRow): McpServer {
  const { testedAt, testProblem } = row
  // The schema drops what the contract does not name, the credentials among it.
  return McpServerSchema.parse({
    ...row,
    tools: foundToolsOf(row),
    lastTest: testedAt && { at: testedAt.toISOString(), ok: testProblem === null, problem: testProblem },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

/** Refuses an address that can never work. What its name resolves to is checked again for each connection. */
function checkUrl({ allowPrivate }: McpDeps, address: string): string {
  const url = new URL(address)
  try {
    checkAddress(url, { allowPrivate })
    // The credentials, and what a model sends, would be readable on the way.
    if (url.protocol !== 'https:' && !allowPrivate)
      throw new AddressRefused('Give an address that starts with https://.')
  } catch (error) {
    if (!(error instanceof AddressRefused)) throw error
    throw new HttpError(422, 'address_refused', error.message, [{ path: 'url', message: error.message }])
  }
  return url.href
}

/** Everyone in the organization can read the command, and it is sent to their computers. */
function checkCommand({ command, args }: { command: string | null; args: string[] }): void {
  const at = [command ?? '', ...args].findIndex((part) => redactSecrets(part) !== part)
  if (at === -1) return
  const message = 'This looks like a secret. Everyone can read the command: name an environment variable instead.'
  throw new HttpError(422, 'secret_in_command', message, [{ path: at === 0 ? 'command' : `args.${at - 1}`, message }])
}

/** The columns for new credentials. */
function sealed({ cipher }: McpDeps, id: string, credentials: Credentials | null) {
  if (!credentials) return { credentialsEnc: null, credentialHeaders: [] }
  if (!cipher) throw new HttpError(503, 'vault_not_configured', 'REPO_CREDENTIAL_KEY is not set on the server.')
  const { token, headers } = credentials
  const sent = Object.fromEntries([
    ...(token === undefined ? [] : [['Authorization', `Bearer ${token}`]]),
    ...headers.map(({ name, value }) => [name, value]),
  ]) as Record<string, string>
  return {
    credentialsEnc: cipher.encrypt(JSON.stringify(sent), mcpBinding(id)),
    credentialHeaders: Object.keys(sent),
  }
}

const ofOrg = ({ me }: Pick<Caller, 'me'>, id: string) =>
  and(eq(mcpServers.orgId, me.organization.id), eq(mcpServers.id, id))

const noServer = () => notFound('There is no such MCP server.')

async function record(
  tx: Tx,
  { me, ...origin }: Caller,
  action: string,
  id: string,
  change: { before?: Record<string, unknown>; after?: Record<string, unknown> },
) {
  await recordAudit(tx, {
    orgId: me.organization.id,
    actorId: me.user.id,
    client: clientOf(origin),
    action,
    targetType: 'mcp_server',
    targetId: id,
    ...change,
    after: { ...change.after, authMethod: origin.authMethod },
  })
}

/** What the audit log keeps about a server: the names of the headers, and no value. */
const audited = (row: McpServerRow) => {
  const { name, transport, url, credentialHeaders, command, args, envNames, enabled } = row
  return transport === 'http'
    ? { name, transport, url, credentialHeaders, enabled }
    : { name, transport, command, args, envNames, enabled }
}

async function freeSlug(tx: Tx, orgId: string, name: string, except?: string): Promise<string> {
  const slug = slugOf(name)
  const [taken] = await tx
    .select({ name: mcpServers.name })
    .from(mcpServers)
    .where(and(eq(mcpServers.orgId, orgId), eq(mcpServers.slug, slug), ...(except ? [ne(mcpServers.id, except)] : [])))
  if (!taken) return slug
  const message = `This name is too close to the one of ${taken.name}. The names of their tools would be the same.`
  throw new HttpError(409, 'name_taken', message)
}

/** Every server of the organization, also those that are off. For the API only: the rows hold the credentials. */
export const mcpServersOf = (db: Db, orgId: string): Promise<McpServerRow[]> =>
  db.select().from(mcpServers).where(eq(mcpServers.orgId, orgId)).orderBy(asc(mcpServers.createdAt))

export async function listMcpServers({ db, cipher }: McpDeps, me: Caller['me']): Promise<McpServerList> {
  const rows = await mcpServersOf(db, me.organization.id)
  return { servers: rows.map(present), canStoreCredentials: cipher !== null }
}

export async function createMcpServer(deps: McpDeps, caller: Caller, input: CreateInput): Promise<McpServer> {
  const { me } = caller
  assertCan(actorFor(me.user), 'org.manage')
  // Made before the insert, so that the credentials can be bound to it.
  const id = randomUUID()
  const { name, transport, enabled } = input
  const fields =
    input.transport === 'http'
      ? { url: checkUrl(deps, input.url), ...sealed(deps, id, input.credentials) }
      : { command: input.command, args: input.args, envNames: input.envNames }
  if (input.transport === 'stdio') checkCommand(input)
  return deps.db.transaction(async (tx) => {
    const slug = await freeSlug(tx, me.organization.id, name)
    const [row] = await tx
      .insert(mcpServers)
      .values({ id, orgId: me.organization.id, name, slug, transport, enabled, ...fields, createdById: me.user.id })
      .returning()
    await record(tx, caller, 'mcp_server.created', id, { after: audited(row!) })
    return present(row!)
  })
}

export async function updateMcpServer(
  deps: McpDeps,
  caller: Caller,
  id: string,
  input: UpdateInput,
): Promise<McpServer> {
  assertCan(actorFor(caller.me.user), 'org.manage')
  const changed = await deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(mcpServers).where(ofOrg(caller, id)).for('update')
    if (!row) throw noServer()
    const { name = row.name, enabled = row.enabled, url, credentials, command, args, envNames } = input
    const isHttp = row.transport === 'http'
    const misplaced = isHttp ? [command, args, envNames] : [url, credentials]
    if (misplaced.some((value) => value !== undefined)) {
      const message = isHttp ? 'A remote server has no command.' : 'A command has no address and no credentials.'
      throw new HttpError(400, 'invalid_request', message)
    }
    const next = {
      name,
      slug: name === row.name ? row.slug : await freeSlug(tx, row.orgId, name, id),
      enabled,
      url: url === undefined ? row.url : checkUrl(deps, url),
      command: command ?? row.command,
      args: args ?? row.args,
      envNames: envNames ?? row.envNames,
      ...(credentials === undefined
        ? { credentialsEnc: row.credentialsEnc, credentialHeaders: row.credentialHeaders }
        : sealed(deps, id, credentials)),
    }
    checkCommand(next)
    const before = audited(row)
    const after = audited({ ...row, ...next })
    const isOther = next.url !== row.url || next.credentialsEnc !== row.credentialsEnc
    if (!isOther && JSON.stringify(before) === JSON.stringify(after)) return row
    // What came out for the old address or credentials says nothing about the new ones.
    const untested = isOther ? { foundTools: [], testedAt: null, testProblem: null } : {}
    const [updated] = await tx
      .update(mcpServers)
      .set({ ...next, ...untested, updatedAt: new Date() })
      .where(eq(mcpServers.id, id))
      .returning()
    await record(tx, caller, 'mcp_server.updated', id, {
      before,
      after: { ...after, ...(credentials === undefined ? {} : { credentialsReplaced: true }) },
    })
    return updated!
  })
  // Another instance of the API sees the change when it next reads the row.
  deps.connections.close({ id })
  return present(changed)
}

export async function deleteMcpServer({ db, connections }: McpDeps, caller: Caller, id: string): Promise<void> {
  assertCan(actorFor(caller.me.user), 'org.manage')
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(mcpServers).where(ofOrg(caller, id)).returning()
    if (!row) throw noServer()
    await record(tx, caller, 'mcp_server.deleted', id, { before: audited(row) })
  })
  connections.close({ id })
}

/** Connects to a server that is not saved, so that an admin can see whether the details are right. */
export async function tryMcpServer(deps: McpDeps, { me }: Caller, input: CreateInput): Promise<McpTrial> {
  assertCan(actorFor(me.user), 'org.manage')
  if (input.transport === 'stdio') throw new HttpError(409, 'local_command', NOT_STARTED)
  const id = randomUUID()
  const { name } = input
  const row: McpServerRow = {
    ...{ id, orgId: me.organization.id, name, slug: slugOf(name), transport: 'http', enabled: true },
    ...{ url: checkUrl(deps, input.url), ...sealed(deps, id, input.credentials) },
    ...{ command: null, args: [], envNames: [], foundTools: [], testedAt: null, testProblem: null },
    ...{ createdById: me.user.id, createdAt: new Date(), updatedAt: new Date() },
  }
  try {
    const tools = await deps.connections.test(row)
    const foundTools = tools.map(({ tool, title, description, readOnly }) => ({
      ...{ name: tool, title, description, readOnly },
    }))
    return { problem: null, tools: foundToolsOf({ slug: row.slug, foundTools }) }
  } catch (error) {
    if (!(error instanceof McpProblem)) throw error
    return { problem: error.message, tools: [] }
  }
}

const NOT_STARTED = 'The platform never starts a command. Test this server in VS Code.'

/** Connects to a server, asks for its tools, and keeps the answer. */
export async function testMcpServer(deps: McpDeps, caller: Caller, id: string): Promise<McpServer> {
  const { db, connections } = deps
  assertCan(actorFor(caller.me.user), 'org.manage')
  const [row] = await db.select().from(mcpServers).where(ofOrg(caller, id))
  if (!row) throw noServer()
  if (row.transport === 'stdio') {
    throw new HttpError(409, 'local_command', NOT_STARTED)
  }
  let foundTools = row.foundTools
  let testProblem: string | null = null
  try {
    const tools = await connections.test(row)
    const known = new Set(row.foundTools.map(({ name }) => name))
    foundTools = tools.map(({ tool: name, title, description, readOnly }) => {
      // After the first test everything would be new.
      return { name, title, description, readOnly, isNew: known.size > 0 && !known.has(name) }
    })
  } catch (error) {
    if (!(error instanceof McpProblem)) throw error
    testProblem = error.message
  }
  return db.transaction(async (tx) => {
    const [tested] = await tx
      .update(mcpServers)
      .set({ foundTools, testProblem, testedAt: new Date() })
      // Not when the address or the credentials were changed in the meantime.
      .where(
        and(
          eq(mcpServers.id, id),
          eq(mcpServers.url, row.url!),
          row.credentialsEnc === null
            ? isNull(mcpServers.credentialsEnc)
            : eq(mcpServers.credentialsEnc, row.credentialsEnc),
        ),
      )
      .returning()
    if (!tested) throw new HttpError(409, 'server_changed', 'The server was changed during the test. Test it again.')
    const after = { name: row.name, ok: testProblem === null, tools: foundTools.length }
    await record(tx, caller, 'mcp_server.tested', id, { after })
    return present(tested)
  })
}
