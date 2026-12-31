// The AI providers that organization admins add (ADR 0016). A key is encrypted, and leaves this file only inside a client
// that sends it to its provider. Organization admins only.
import {
  actorFor,
  AI_PROVIDER_ADDRESSES,
  AiProviderSchema,
  type AiProvider,
  type AiProviderKind,
  type AiProviderList,
  type CreateAiProviderInputSchema,
  type UpdateAiProviderInputSchema,
} from '@adlc/contracts'
import { randomUUID } from 'node:crypto'
import { and, asc, eq, ne, sql } from 'drizzle-orm'
import type { z } from 'zod'
import { clientOf, recordAudit } from '../audit/record.js'
import { assertCan } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { aiProviders } from '../db/schema.js'
import { describeFailure, HttpError, notFound } from '../errors.js'
import { AddressRefused, checkAddress } from '../net/addresses.js'
import { guardedFetch } from '../net/guardedFetch.js'
import type { Caller } from '../projects/service.js'
import type { CredentialBinding, CredentialCipher } from '../repos/cipher.js'
import { describeModel } from './catalog.js'
import { AiClient, AiError } from './client.js'

export interface ProviderDeps {
  db: Db
  /** Null without REPO_CREDENTIAL_KEY: no key can then be stored or used. */
  cipher: CredentialCipher | null
  /** Whether a provider may be on a private network (AI_ALLOW_PRIVATE_ADDRESSES). */
  allowPrivate: boolean
}

export type ProviderRow = typeof aiProviders.$inferSelect

const bindingOf = (rowId: string): CredentialBinding => ({ table: 'ai_providers', rowId })

function requireCipher(cipher: CredentialCipher | null): CredentialCipher {
  if (cipher) return cipher
  throw new HttpError(503, 'vault_not_configured', 'REPO_CREDENTIAL_KEY is not set on the server.')
}

/** What may leave the API: never the key, not even encrypted. */
function present(row: ProviderRow): AiProvider {
  const { testedAt, testProblem, foundModels } = row
  // The schema drops what the contract does not name, the key among it.
  return AiProviderSchema.parse({
    ...row,
    lastTest: testedAt && {
      at: testedAt.toISOString(),
      ok: testProblem === null,
      problem: testProblem,
      models: foundModels.length,
    },
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  })
}

/** The list of models of Anthropic is not part of its OpenAI-compatible layer: it wants a version, and gives 20 at a time. */
const MODEL_LISTS: Partial<Record<AiProviderKind, { query: string; headers: Record<string, string> }>> = {
  anthropic: { query: '?limit=1000', headers: { 'anthropic-version': '2023-06-01' } },
}

/** A client for one model of a stored provider. Embeddings always use the AI_* settings, so it has none. */
export function clientFor({ cipher, allowPrivate }: ProviderDeps, row: ProviderRow, model: string): AiClient {
  const vault = requireCipher(cipher)
  let apiKey: string
  try {
    apiKey = vault.decrypt(row.keyEnc, bindingOf(row.id))
  } catch {
    // REPO_CREDENTIAL_KEY has changed since the key was stored.
    throw new HttpError(
      409,
      'model_unavailable',
      `The key of ${row.name} cannot be read. An administrator has to replace it.`,
    )
  }
  const contextWindow = describeModel(model, row.kind).contextWindow ?? null
  return new AiClient(
    { baseUrl: row.baseUrl, apiKey, chatModel: model, embeddingModel: null, contextWindow },
    {
      name: row.name,
      fetch: (url, init) => guardedFetch(url, init, { allowPrivate }),
      ...(MODEL_LISTS[row.kind] ? { models: MODEL_LISTS[row.kind]! } : {}),
    },
  )
}

/** Refuses an address that can never work. What its name resolves to is checked again for each connection. */
function checkBaseUrl({ allowPrivate }: ProviderDeps, address: string): string {
  const url = new URL(address)
  try {
    checkAddress(url, { allowPrivate })
    // The key would be readable on the way.
    if (url.protocol !== 'https:' && !allowPrivate)
      throw new AddressRefused('Give an address that starts with https://.')
  } catch (error) {
    if (!(error instanceof AddressRefused)) throw error
    throw new HttpError(422, 'address_refused', error.message, [{ path: 'baseUrl', message: error.message }])
  }
  return url.href.replace(/\/+$/, '')
}

const ofOrg = ({ me }: Pick<Caller, 'me'>, id: string) =>
  and(eq(aiProviders.orgId, me.organization.id), eq(aiProviders.id, id))

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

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
    targetType: 'ai_provider',
    targetId: id,
    ...change,
    after: { ...change.after, authMethod: origin.authMethod },
  })
}

/** What the audit log keeps about a provider. */
const audited = ({ name, kind, baseUrl, enabled, extraModels }: ProviderRow) => ({
  name,
  kind,
  baseUrl,
  enabled,
  extraModels,
})

async function assertNameIsFree(tx: Tx, orgId: string, name: string, except?: string): Promise<void> {
  const [taken] = await tx
    .select({ id: aiProviders.id })
    .from(aiProviders)
    .where(
      and(
        eq(aiProviders.orgId, orgId),
        eq(sql`lower(${aiProviders.name})`, name.toLowerCase()),
        ...(except ? [ne(aiProviders.id, except)] : []),
      ),
    )
  if (taken) throw new HttpError(409, 'name_taken', 'There is already a provider with this name.')
}

export async function listProviders(
  { db, cipher }: ProviderDeps,
  me: Caller['me'],
  serverModel: string | null,
): Promise<AiProviderList> {
  assertCan(actorFor(me.user), 'org.manage')
  const rows = await providersOf(db, me.organization.id)
  return { providers: rows.map(present), canStoreKeys: cipher !== null, serverModel }
}

/** Every provider of the organization, also those that are off. For the server only: the rows hold the keys. */
export const providersOf = (db: Db, orgId: string): Promise<ProviderRow[]> =>
  db.select().from(aiProviders).where(eq(aiProviders.orgId, orgId)).orderBy(asc(aiProviders.createdAt))

export async function createProvider(
  deps: ProviderDeps,
  caller: Caller,
  input: z.output<typeof CreateAiProviderInputSchema>,
): Promise<AiProvider> {
  const { me } = caller
  assertCan(actorFor(me.user), 'org.manage')
  const vault = requireCipher(deps.cipher)
  const { name, kind, enabled, extraModels, apiKey } = input
  const baseUrl = kind === 'compatible' ? checkBaseUrl(deps, input.baseUrl!) : AI_PROVIDER_ADDRESSES[kind]
  // Made before the insert, so that the key can be bound to it.
  const id = randomUUID()
  return deps.db.transaction(async (tx) => {
    await assertNameIsFree(tx, me.organization.id, name)
    const keyEnc = vault.encrypt(apiKey, bindingOf(id))
    const [row] = await tx
      .insert(aiProviders)
      .values({
        id,
        orgId: me.organization.id,
        name,
        kind,
        baseUrl,
        keyEnc,
        enabled,
        extraModels,
        createdById: me.user.id,
      })
      .returning()
    await record(tx, caller, 'ai_provider.created', id, { after: audited(row!) })
    return present(row!)
  })
}

export async function updateProvider(
  deps: ProviderDeps,
  caller: Caller,
  id: string,
  input: z.output<typeof UpdateAiProviderInputSchema>,
): Promise<AiProvider> {
  assertCan(actorFor(caller.me.user), 'org.manage')
  return deps.db.transaction(async (tx) => {
    const [row] = await tx.select().from(aiProviders).where(ofOrg(caller, id)).for('update')
    if (!row) throw notFound('There is no such provider.')
    const { apiKey, baseUrl, name = row.name, enabled = row.enabled, extraModels = row.extraModels } = input
    if (baseUrl !== undefined && row.kind !== 'compatible') {
      throw new HttpError(400, 'invalid_request', 'The address of this kind of provider cannot be changed.')
    }
    if (name !== row.name) await assertNameIsFree(tx, row.orgId, name, id)
    const next = {
      name,
      enabled,
      extraModels,
      baseUrl: baseUrl === undefined ? row.baseUrl : checkBaseUrl(deps, baseUrl),
    }
    const newKey = apiKey !== undefined && {
      keyEnc: requireCipher(deps.cipher).encrypt(apiKey, bindingOf(id)),
      // What came out for the old key says nothing about the new one.
      foundModels: [],
      testedAt: null,
      testProblem: null,
    }
    const before = audited(row)
    const after = { ...before, ...next }
    if (!newKey && JSON.stringify(before) === JSON.stringify(after)) return present(row)
    const [changed] = await tx
      .update(aiProviders)
      .set({ ...next, ...newKey, updatedAt: new Date() })
      .where(eq(aiProviders.id, id))
      .returning()
    await record(tx, caller, 'ai_provider.updated', id, {
      before,
      after: { ...after, ...(newKey ? { keyReplaced: true } : {}) },
    })
    return present(changed!)
  })
}

export async function deleteProvider({ db }: ProviderDeps, caller: Caller, id: string): Promise<void> {
  assertCan(actorFor(caller.me.user), 'org.manage')
  await db.transaction(async (tx) => {
    const [row] = await tx.delete(aiProviders).where(ofOrg(caller, id)).returning()
    if (!row) throw notFound('There is no such provider.')
    await record(tx, caller, 'ai_provider.deleted', id, { before: audited(row) })
  })
}

/** Asks the provider for its models, which shows whether the address and the key work, and keeps the answer. */
export async function testProvider(deps: ProviderDeps, caller: Caller, id: string): Promise<AiProvider> {
  const { db } = deps
  assertCan(actorFor(caller.me.user), 'org.manage')
  const [row] = await db.select().from(aiProviders).where(ofOrg(caller, id))
  if (!row) throw notFound('There is no such provider.')
  let foundModels = row.foundModels
  let testProblem: string | null = null
  try {
    foundModels = await clientFor(deps, row, '').listModels()
  } catch (error) {
    // Their messages name the provider and hold nothing secret.
    if (error instanceof AiError || error instanceof HttpError) testProblem = error.message
    else testProblem = `The test failed (${describeFailure(error)}).`
  }
  return db.transaction(async (tx) => {
    const [tested] = await tx
      .update(aiProviders)
      .set({ foundModels, testProblem, testedAt: new Date() })
      // Not when the key was replaced in the meantime.
      .where(and(eq(aiProviders.id, id), eq(aiProviders.keyEnc, row.keyEnc)))
      .returning()
    if (!tested)
      throw new HttpError(409, 'provider_changed', 'The provider was changed during the test. Test it again.')
    await record(tx, caller, 'ai_provider.tested', id, { after: { name: row.name, ok: testProblem === null } })
    return present(tested)
  })
}
