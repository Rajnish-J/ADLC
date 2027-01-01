import { generateKeyPairSync } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { PLATFORM_PARTS, PlatformStatusSchema, type PlatformStatus } from '@adlc/contracts'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi, type TestApiOptions } from '../../../../tests/apiProject.js'
import { createAiClient } from '../ai/client.js'
import { aiProviders } from '../db/schema.js'
import { healthProbes } from '../health.js'
import { CredentialCipher } from '../repos/cipher.js'
import { GitHubClient } from '../repos/github.js'
import { platformStatus, type StatusDeps } from './status.js'

/** Each has a part that can be found again, wherever it comes out. */
const WORD = 'hunter2battery'
const KEY = Buffer.from(`${WORD}${'x'.repeat(32 - WORD.length)}`).toString('base64')
const PRIVATE_KEY = generateKeyPairSync('rsa', { modulusLength: 2048 })
  .privateKey.export({ type: 'pkcs1', format: 'pem' })
  .toString()

let api: Awaited<ReturnType<typeof openTestApi>>
let provider: Server
let providerStatus: number
beforeAll(async () => {
  provider = createServer((_request, response) => {
    response.writeHead(providerStatus, { 'content-type': 'application/json' })
    response.end(JSON.stringify(providerStatus === 200 ? { data: [{ id: 'm' }] } : { error: `no ${WORD}` }))
  })
  await new Promise<void>((done) => provider.listen(0, '127.0.0.1', done))
  api = await openTestApi(options())
})
afterAll(async () => {
  await api?.close()
  provider.close()
})
beforeEach(() => void (providerStatus = 200))
afterEach(() => api.db.delete(aiProviders))

const address = () => `http://127.0.0.1:${(provider.address() as AddressInfo).port}`
const ai = () => ({
  ...{ baseUrl: `${address()}/${WORD}`, apiKey: `sk-${WORD}`, chatModel: `model-${WORD}` },
  ...{ embeddingModel: `embed-${WORD}`, contextWindow: null },
})
const options = (): TestApiOptions => ({
  ai: ai(),
  cipher: new CredentialCipher(KEY),
  githubWebhookSecret: WORD,
  signIn: ['google'],
  orchestrator: { url: `http://ada:${WORD}@127.0.0.1:1`, token: WORD },
})

const statesOf = ({ parts }: PlatformStatus) => Object.fromEntries(parts.map(({ id, state }) => [id, state]))

describe('GET /platform/status', () => {
  it('is for organization admins only', async () => {
    const project = await api.addProject('DEMO')
    for (const person of [await api.person('owner', project.id), await api.person(null)]) {
      const response = await person.call('GET', '/platform/status')
      expect([response.statusCode, response.json()]).toMatchObject([403, { error: 'forbidden' }])
    }
  })

  it('says what is set up, and nothing of the settings', async () => {
    const admin = await api.person(null, undefined, 'org_admin')
    const { user, organization } = admin.caller.me
    const row = { orgId: organization.id, kind: 'compatible' as const, createdById: user.id, keyEnc: 'v2:a:b:c' }
    await api.db.insert(aiProviders).values([
      { ...row, name: `One ${WORD}`, baseUrl: `https://${WORD}.example.com` },
      { ...row, name: 'Two', baseUrl: 'https://two.example.com', testProblem: `refused ${WORD}` },
    ])
    const response = await admin.call('GET', '/platform/status')
    expect(response.statusCode).toBe(200)
    // The schema is strict, so a new field needs a decision.
    const status = PlatformStatusSchema.parse(response.json())
    expect(status.parts.map(({ id }) => id)).toEqual(PLATFORM_PARTS)
    expect(statesOf(status)).toMatchObject({
      ...{ sign_in: 'set_up', vault: 'set_up', ai: 'works', embeddings: 'set_up', github_webhooks: 'set_up' },
    })
    expect(status).toMatchObject({ signIn: ['google'], aiProviders: { added: 2, failed: 1 } })
    expect(status.limits.find(({ id }) => id === 'chat')).toEqual({ id: 'chat', max: 30, seconds: 600 })
    for (const secret of [WORD, KEY, 'http', '127.0.0.1', 'example.com', 'postgres', '@', 'sk-']) {
      expect(response.body, secret).not.toContain(secret)
    }
  })
})

describe('platformStatus', () => {
  const never = () => new Promise<never>(() => {})
  const fails = async () => {
    throw new Error(`password ${WORD} for postgres://ada:${WORD}@db.internal failed`)
  }
  const github = (fetch: typeof globalThis.fetch) =>
    new GitHubClient({ app: { appId: '1', privateKey: PRIVATE_KEY }, fetch })
  const read = async (deps: Partial<StatusDeps>) => {
    const admin = await api.person(null, undefined, 'org_admin')
    const none = { health: null, signIn: [], ai: null, github: null, hasVault: false, hasWebhooks: false }
    return platformStatus({ db: api.db, ...none, ...deps }, admin.caller.me)
  }

  it('names everything as missing when nothing is set up', async () => {
    const status = await read({})
    expect(new Set(Object.values(statesOf(status)))).toEqual(new Set(['missing']))
    expect(status.aiProviders).toBeNull()
  })

  it('does not wait for a part that never answers, and does not say why one fails', async () => {
    const started = performance.now()
    const status = await read({
      health: { database: fails, orchestrator: never },
      ai: { listModels: never, embeddingModel: 'm', embeddingsAvailable: false },
      github: github(never),
      timeoutMs: 200,
    })
    expect(performance.now() - started).toBeLessThan(3_000)
    expect(statesOf(status)).toMatchObject({
      ...{ database: 'down', orchestrator: 'down', ai: 'down', embeddings: 'down', github_app: 'down' },
    })
    expect(JSON.stringify(status)).not.toContain(WORD)
  })

  it('tries the AI provider, and takes one without a list of models as working', async () => {
    const aiState = async () => statesOf(await read({ ai: createAiClient(ai()) })).ai
    expect(await aiState()).toBe('works')
    providerStatus = 404
    expect(await aiState()).toBe('works')
    providerStatus = 401
    expect(await aiState()).toBe('down')
  })

  it('counts a provider of an admin when the settings have none', async () => {
    const admin = await api.person(null, undefined, 'org_admin')
    const { organization } = admin.caller.me
    await api.db.insert(aiProviders).values({
      ...{
        orgId: organization.id,
        kind: 'openai',
        name: 'One',
        baseUrl: 'https://one.example.com',
        keyEnc: 'v2:a:b:c',
      },
    })
    expect(statesOf(await read({ hasVault: true })).ai).toBe('set_up')
    expect(statesOf(await read({ hasVault: false })).ai).toBe('missing')
  })

  it('asks GitHub for the app, and looks at the database and the orchestrator', async () => {
    const asked: string[] = []
    const answer = (status: number) =>
      github(async (url) => {
        asked.push(String(url))
        return Response.json({ id: 1, name: WORD }, { status })
      })
    const health = healthProbes(api.db, address())
    expect(statesOf(await read({ health, github: answer(200) }))).toMatchObject({
      ...{ database: 'works', orchestrator: 'works', github_app: 'works' },
    })
    expect(asked).toEqual(['https://api.github.com/app'])
    expect(statesOf(await read({ github: answer(401) })).github_app).toBe('down')
  })
})
