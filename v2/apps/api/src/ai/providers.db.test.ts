// Stored AI providers over HTTP, against fake ones: who may change them, that a key never comes back, and that a chat
// uses the provider of its model.
import { AiModelsSchema, AiProviderListSchema, AiProviderSchema, type AiProvider } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { aiProviders } from '../db/schema.js'
import { CredentialCipher } from '../repos/cipher.js'
import { sendJson, sendStream, startFakeProvider, type FakeHandler } from './fakeProvider.js'

const KEY = 'sk-made-up-second-key'
const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))

type Api = Awaited<ReturnType<typeof openTestApi>>
type Fake = Awaited<ReturnType<typeof startFakeProvider>>
type Call = Awaited<ReturnType<Awaited<ReturnType<Api['person']>>['signIn']>>

let first: Fake
let second: Fake
/** With the AI_* settings, and addresses on this computer allowed. */
let api: Api
let admin: Call
let adminToken: Call

const says =
  (text: string, models: string[] = []): FakeHandler =>
  ({ method }, response) =>
    method === 'GET'
      ? sendJson(response, 200, { data: models.map((id) => ({ id })) })
      : sendStream(response, [
          `data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: text }, finish_reason: 'stop' }] })}\n\n`,
          'data: [DONE]\n\n',
        ])

beforeAll(async () => {
  ;[first, second] = await Promise.all([startFakeProvider(), startFakeProvider()])
  api = await openTestApi({
    ai: {
      baseUrl: first.url,
      apiKey: 'first-key',
      chatModel: 'chat-model',
      embeddingModel: 'embedding-model',
      contextWindow: 128_000,
    },
    cipher,
    allowPrivateAi: true,
  })
})
afterAll(async () => {
  await Promise.all([first?.close(), second?.close(), api?.close()])
})
beforeEach(async () => {
  await api.reset()
  await api.db.delete(aiProviders)
  first.requests.length = second.requests.length = 0
  first.answer(says('from the first', ['chat-model']))
  second.answer(says('from the second', ['big-model', 'small-model', 'text-embedding-3']))
  const person = await api.person(null, undefined, 'org_admin')
  adminToken = person.call
  admin = await person.signIn()
})

const input = (values: object = {}) => ({
  name: 'Second',
  kind: 'compatible',
  baseUrl: second.url,
  apiKey: KEY,
  ...values,
})

async function add(values: object = {}, call = admin): Promise<AiProvider> {
  const response = await call('POST', '/ai/providers', input(values))
  expect(response.statusCode, response.body).toBe(201)
  return AiProviderSchema.parse(response.json())
}

const models = async (call = admin) => AiModelsSchema.parse((await call('GET', '/ai/models')).json())

async function chatWith(model: string | null, call = admin) {
  const session = (await call('POST', '/chat/sessions', { assistant: 'default', projectId: null, model })).json().id
  const say = () => call('POST', `/chat/sessions/${session}/turns`, { content: 'Hello' })
  return { session, say }
}

describe('changing providers', () => {
  it('stores the key encrypted and bound to its row, and never gives it back', async () => {
    const provider = await add()
    expect(provider).toMatchObject({
      name: 'Second',
      kind: 'compatible',
      enabled: true,
      extraModels: [],
      lastTest: null,
    })
    const [row] = await api.db.select().from(aiProviders)
    expect(row!.keyEnc).toMatch(/^v2:/)
    expect(cipher.decrypt(row!.keyEnc, { table: 'ai_providers', rowId: provider.id })).toBe(KEY)
    expect(() => cipher.decrypt(row!.keyEnc, { table: 'ai_providers', rowId: crypto.randomUUID() })).toThrow()

    const path = `/ai/providers/${provider.id}`
    const responses = [
      await admin('GET', '/ai/providers'),
      await admin('POST', `${path}/test`),
      await admin('PATCH', path, { apiKey: `${KEY}-2`, name: 'Renamed' }),
      await admin('GET', '/ai/models'),
      await admin('DELETE', path),
    ]
    expect(responses.map(({ statusCode }) => statusCode)).toEqual([200, 200, 200, 200, 204])
    const entries = (await api.audit()).filter(({ targetId }) => targetId === provider.id)
    expect(entries.map(({ action }) => action)).toEqual([
      'ai_provider.created',
      'ai_provider.tested',
      'ai_provider.updated',
      'ai_provider.deleted',
    ])
    expect(entries[2]!.after).toMatchObject({ name: 'Renamed', keyReplaced: true })
    for (const text of [...responses.map(({ body }) => body), JSON.stringify(entries)]) {
      expect(text).not.toContain(KEY)
      expect(text).not.toContain('v2:')
    }
  })

  it('is for organization admins only', async () => {
    const { id } = await add()
    const member = await (await api.person(null)).signIn()
    const requests: [Parameters<Call>[0], string, object?][] = [
      ['GET', '/ai/providers'],
      ['POST', '/ai/providers', input({ name: 'Third' })],
      ['PATCH', `/ai/providers/${id}`, { enabled: false }],
      ['POST', `/ai/providers/${id}/test`],
      ['DELETE', `/ai/providers/${id}`],
    ]
    for (const request of requests) expect((await member(...request)).statusCode, request.join(' ')).toBe(403)
    expect(second.requests).toHaveLength(0)
    // An access token of an admin can look, and change nothing.
    for (const request of requests.slice(1)) {
      expect((await adminToken(...request)).json().error, request.join(' ')).toBe('session_required')
    }
    const list = AiProviderListSchema.parse((await adminToken('GET', '/ai/providers')).json())
    expect(list).toMatchObject({ canStoreKeys: true, serverModel: 'chat-model', providers: [{ id, enabled: true }] })
  })

  it('refuses what cannot work', async () => {
    await add()
    const { id } = await add({ kind: 'groq', name: 'Groq', baseUrl: undefined })
    const refusals = [
      [await admin('POST', '/ai/providers', input({ name: 'SECOND' })), 409],
      [await admin('PATCH', `/ai/providers/${id}`, { name: 'second' }), 409],
      [await admin('PATCH', `/ai/providers/${id}`, { baseUrl: second.url, apiKey: KEY }), 400],
      [await admin('PATCH', `/ai/providers/${id}`, { baseUrl: second.url }), 400],
      [await admin('POST', '/ai/providers', input({ name: 'A', baseUrl: undefined })), 400],
      [await admin('POST', '/ai/providers', input({ name: 'A', kind: 'openai' })), 400],
      [await admin('POST', '/ai/providers', input({ name: 'A', baseUrl: 'https://me:pw@example.com' })), 400],
      [await admin('POST', '/ai/providers', input({ name: 'A', apiKey: 'two words' })), 400],
      [await admin('PATCH', `/ai/providers/${crypto.randomUUID()}`, { name: 'B' }), 404],
      [await admin('DELETE', '/ai/providers/nothing'), 404],
    ] as const
    expect(refusals.map(([response]) => response.statusCode)).toEqual(refusals.map(([, status]) => status))
  })

  it('tests the key, and says what is wrong without the words of the provider', async () => {
    const { id } = await add()
    const test = async () => AiProviderSchema.parse((await admin('POST', `/ai/providers/${id}/test`)).json()).lastTest
    expect(await test()).toMatchObject({ ok: true, problem: null, models: 3 })
    expect(second.requests[0]!.headers.authorization).toBe(`Bearer ${KEY}`)

    second.answer((_request, response) => sendJson(response, 401, { error: { message: `Bad key ${KEY}` } }))
    const problem = 'Second refused the key. Ask an administrator to replace it.'
    expect(await test()).toMatchObject({ ok: false, problem })
    expect((await models()).models.filter(({ provider }) => provider).map((model) => model.problem)).toEqual([
      problem,
      problem,
    ])
    // A new key has not been tried yet.
    const response = await admin('PATCH', `/ai/providers/${id}`, { apiKey: 'another-key' })
    expect(response.json().lastTest).toBeNull()
  })
})

describe('the models', () => {
  it('lists the ones of the settings first, then those of each provider that is on', async () => {
    const { id } = await add({ extraModels: ['hidden-model'] })
    const claude = await add({ name: 'Claude', kind: 'anthropic', baseUrl: undefined })
    await add({ name: 'Off', enabled: false, extraModels: ['off-model'] })
    await admin('POST', `/ai/providers/${id}/test`)
    // Everybody can see them, without the address.
    const member = (await api.person(null)).call
    const { models: list, ...rest } = await models(member)
    expect(rest).toEqual({ configured: true, defaultModel: 'chat-model', contextWindow: 128_000 })
    const provider = { id, name: 'Second', kind: 'compatible' }
    expect(list.slice(0, 4)).toEqual([
      { id: 'chat-model' },
      { id: `${id}/big-model`, provider },
      { id: `${id}/small-model`, provider },
      { id: `${id}/hidden-model`, provider },
    ])
    // Not tested yet, so the catalog says what there is.
    expect(list.slice(4).every((model) => model.id.startsWith(`${claude.id}/claude-`))).toBe(true)
    expect(list[4]).toMatchObject({ label: 'Claude Fable 5.2', contextWindow: 1_000_000, price: { input: 8 } })
    expect((await member('GET', '/ai/models')).body).not.toContain(second.url)
  })
})

describe('a chat', () => {
  it('uses the address and the key of the provider that its model belongs to', async () => {
    const { id } = await add()
    const { say } = await chatWith(`${id}/big-model`)
    expect((await say()).body).toContain('from the second')
    expect(first.requests).toHaveLength(0)
    expect(second.requests).toHaveLength(1)
    expect(second.requests[0]).toMatchObject({
      path: '/v1/chat/completions',
      headers: { authorization: `Bearer ${KEY}` },
      body: { model: 'big-model' },
    })
  })

  it('uses the AI_* settings for their models and without a pick', async () => {
    await add()
    for (const model of [null, 'chat-model', 'vendor/other-model']) {
      const { say } = await chatWith(model)
      expect((await say()).body).toContain('from the first')
    }
    expect(first.requests.map(({ body }) => body!.model)).toEqual(['chat-model', 'chat-model', 'vendor/other-model'])
    expect(first.requests.every(({ headers }) => headers.authorization === 'Bearer first-key')).toBe(true)
    expect(second.requests).toHaveLength(0)
  })

  it('says it clearly when the provider is off or gone, keeps the chat, and works with another model', async () => {
    const { id } = await add()
    const { session, say } = await chatWith(`${id}/big-model`)
    await admin('PATCH', `/ai/providers/${id}`, { enabled: false })
    const off = await say()
    expect([off.statusCode, off.json()]).toEqual([
      409,
      { error: 'model_unavailable', message: 'Second is switched off. Pick another model.' },
    ])
    await admin('DELETE', `/ai/providers/${id}`)
    expect((await say()).json().message).toBe('The provider of this model was removed. Pick another model.')
    // The message was not saved, so that the person can send it again.
    expect((await admin('GET', `/chat/sessions/${session}`)).json().messages).toEqual([])
    await admin('PATCH', `/chat/sessions/${session}`, { model: null })
    expect((await say()).body).toContain('from the first')
  })

  it('names the provider that refused, and never the key', async () => {
    const { id } = await add()
    const { say } = await chatWith(`${id}/big-model`)
    second.answer((_request, response) => sendJson(response, 402, { error: `No credit for ${KEY}` }))
    const { body } = await say()
    expect(body).toContain('Second is out of credit. Ask an administrator to check the account.')
    expect(body).not.toContain(KEY)
  })

  it('says it when the key cannot be read any more', async () => {
    const { id } = await add()
    const keyEnc = new CredentialCipher(Buffer.alloc(32, 8).toString('base64')).encrypt(KEY, {
      table: 'ai_providers',
      rowId: id,
    })
    await api.db.update(aiProviders).set({ keyEnc }).where(eq(aiProviders.id, id))
    const response = await (await chatWith(`${id}/big-model`)).say()
    expect(response.json().message).toBe('The key of Second cannot be read. An administrator has to replace it.')
  })
})

describe('without the AI_* settings', () => {
  let bare: Api
  let call: Call
  beforeAll(async () => {
    bare = await openTestApi({ cipher })
    call = await (await bare.person(null, undefined, 'org_admin')).signIn()
  })
  afterAll(() => bare?.close())

  it('works with stored providers alone, and refuses private addresses', async () => {
    expect((await (await chatWith(null, call)).say()).json().error).toBe('ai_not_configured')
    for (const baseUrl of [second.url, 'http://localhost:11434/v1', 'https://10.0.0.5/v1', 'http://169.254.169.254']) {
      const response = await call('POST', '/ai/providers', input({ baseUrl }))
      expect([response.statusCode, response.json().error]).toEqual([422, 'address_refused'])
    }
    // The key would be readable on the way.
    expect((await call('POST', '/ai/providers', input({ baseUrl: 'http://api.example.com' }))).statusCode).toBe(422)

    const { id } = await add({ kind: 'anthropic', baseUrl: undefined }, call)
    expect(await models(call)).toMatchObject({ configured: true, defaultModel: `${id}/claude-fable-5-2` })
    // The one that does not work is shown, and never used without a pick.
    await bare.db.update(aiProviders).set({ testProblem: 'Refused.' }).where(eq(aiProviders.id, id))
    const { configured, defaultModel, models: list } = await models(call)
    expect([configured, defaultModel, list[0]!.problem]).toEqual([false, null, 'Refused.'])
    expect((await (await chatWith(null, call)).say()).json().error).toBe('ai_not_configured')
    await bare.db.update(aiProviders).set({ testProblem: null }).where(eq(aiProviders.id, id))
    // Not even one that is already stored, for example from before the setting was changed.
    await bare.db.update(aiProviders).set({ baseUrl: second.url }).where(eq(aiProviders.id, id))
    expect((await (await chatWith(null, call)).say()).body).toContain(
      'Second cannot be used. This address is on a private',
    )
    expect(second.requests).toHaveLength(0)
  })

  it('cannot store a key without REPO_CREDENTIAL_KEY', async () => {
    const open = await openTestApi()
    try {
      const signedIn = await (await open.person(null, undefined, 'org_admin')).signIn()
      expect((await signedIn('POST', '/ai/providers', input({ baseUrl: 'https://example.com' }))).statusCode).toBe(503)
      expect((await signedIn('GET', '/ai/providers')).json()).toEqual({
        providers: [],
        canStoreKeys: false,
        serverModel: null,
      })
    } finally {
      await open.close()
    }
  })
})
