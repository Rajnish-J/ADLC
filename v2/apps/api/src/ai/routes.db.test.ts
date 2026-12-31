import { generateKeyPairSync } from 'node:crypto'
import { AiModelsSchema } from '@adlc/contracts'
import type { AiSettings } from '@adlc/core/env'
import { importJWK, SignJWT } from 'jose'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { buildApp } from '../app.js'
import { createSession, hashSessionId } from '../auth/sessions.js'
import { openDb } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { organizations, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import { sendJson, startFakeProvider } from './fakeProvider.js'

const ISSUER = 'http://localhost:3000'

const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
const publicKey = { kty: 'OKP', crv: 'Ed25519', kid: 'k', x: x! } as const

let database: Awaited<ReturnType<typeof createTestDatabase>>
let connection: ReturnType<typeof openDb>
let provider: Awaited<ReturnType<typeof startFakeProvider>>
let authorization: string

beforeAll(async () => {
  database = await createTestDatabase()
  connection = openDb(database.url)
  const { db } = connection
  await runMigrations(db)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const [user] = await db
    .insert(users)
    .values({ orgId: org!.id, email: 'ada@example.com', displayName: 'Ada', orgRole: 'member' })
    .returning()
  const sid = hashSessionId(await createSession(db, user!.id))
  const now = Math.floor(Date.now() / 1000)
  const jwt = await new SignJWT({ sub: user!.id, sid })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: 'k' })
    .setIssuer(ISSUER)
    .setAudience('adlc-api')
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .sign(await importJWK({ ...publicKey, d: d! }, 'EdDSA'))
  authorization = `Bearer ${jwt}`
  provider = await startFakeProvider()
})
afterAll(async () => {
  await provider?.close()
  await connection?.close()
  await database?.drop()
})

const settings = (): AiSettings => ({
  baseUrl: provider.url,
  apiKey: 'secret-key',
  chatModel: 'chat-model',
  embeddingModel: 'embedding-model',
  contextWindow: 128_000,
})

async function getModels(ai?: AiSettings | null, headers: Record<string, string> = { authorization }) {
  const app = buildApp({ db: connection.db, publicKeys: [publicKey], issuer: ISSUER }, { ai })
  const response = await app.inject({ method: 'GET', url: '/api/v1/ai/models', headers })
  await app.close()
  return response
}

it('needs a signed-in person', async () => {
  expect((await getModels(settings(), {})).statusCode).toBe(401)
})

it.each([null, undefined])('says that AI is not configured (%s)', async (ai) => {
  const response = await getModels(ai)
  expect(response.statusCode).toBe(200)
  expect(AiModelsSchema.parse(response.json())).toEqual({
    configured: false,
    models: [],
    defaultModel: null,
    contextWindow: null,
  })
})

it('lists the chat models of the provider and never the key or address', async () => {
  provider.answer((_request, response) =>
    sendJson(response, 200, { data: [{ id: 'z' }, { id: 'embedding-model' }, { id: 'a' }, { id: 'a' }] }),
  )
  const response = await getModels(settings())
  expect(AiModelsSchema.parse(response.json())).toEqual({
    configured: true,
    models: [{ id: 'a' }, { id: 'chat-model' }, { id: 'z' }],
    defaultModel: 'chat-model',
    contextWindow: 128_000,
  })
  expect(response.body).not.toContain('secret-key')
  expect(response.body).not.toContain(provider.url)
})

it.each([
  ['fails', 500, {}],
  ['is not there', 404, {}],
  ['is empty', 200, { data: [] }],
  ['is not a list', 200, { models: ['a'] }],
])('offers the chat model alone when the list %s', async (_name, status, body) => {
  provider.answer((_request, response) => sendJson(response, status, body))
  const response = await getModels(settings())
  expect(response.statusCode).toBe(200)
  expect(response.json().models).toEqual([{ id: 'chat-model' }])
})
