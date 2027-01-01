// The MCP servers of an organization over HTTP, against one made for the test: who may see and change them, and that a
// credential never comes back.
import { McpServerListSchema, McpServerSchema, type McpServer } from '@adlc/contracts'
import { asc, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { auditLog, mcpServers, organizations } from '../db/schema.js'
import { CredentialCipher } from '../repos/cipher.js'
import { mcpBinding } from './connections.js'
import { startFakeMcp } from './fakeMcpServer.js'

const TOKEN = 'made-up-token-of-the-server'
const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))

type Api = Awaited<ReturnType<typeof openTestApi>>
type Call = Awaited<ReturnType<Awaited<ReturnType<Api['person']>>['signIn']>>

let fake: Awaited<ReturnType<typeof startFakeMcp>>
/** With servers on this computer allowed. */
let api: Api
/** As the API runs: without them, and without a key for credentials. */
let strict: Api
let admin: Call
let adminToken: Call

beforeAll(async () => {
  ;[fake, api, strict] = await Promise.all([
    startFakeMcp(),
    openTestApi({ cipher, allowPrivateMcp: true }),
    openTestApi(),
  ])
})
afterAll(async () => {
  await Promise.all([fake?.close(), api?.close(), strict?.close()])
})
beforeEach(async () => {
  await api.reset()
  await api.db.delete(mcpServers)
  fake.reset()
  const person = await api.person(null, undefined, 'org_admin')
  adminToken = person.call
  admin = await person.signIn()
})

const remote = (values: object = {}) => ({
  transport: 'http',
  name: 'My Server',
  url: fake.url,
  credentials: { token: TOKEN },
  ...values,
})
const local = (values: object = {}) => ({
  transport: 'stdio',
  name: 'Local',
  command: 'npx',
  args: ['-y', 'made-up-server'],
  envNames: ['MADE_UP_TOKEN'],
  ...values,
})

async function add(input: object = remote(), call = admin): Promise<McpServer> {
  const response = await call('POST', '/mcp/servers', input)
  expect(response.statusCode, response.body).toBe(201)
  return McpServerSchema.parse(response.json())
}
const list = async (call = admin) => McpServerListSchema.parse((await call('GET', '/mcp/servers')).json())
const rowOf = async (id: string) => (await api.db.select().from(mcpServers).where(eq(mcpServers.id, id)))[0]!
const test = async (id: string) => McpServerSchema.parse((await admin('POST', `/mcp/servers/${id}/test`)).json())
const audit = (id: string) =>
  api.db.select().from(auditLog).where(eq(auditLog.targetId, id)).orderBy(asc(auditLog.createdAt))

describe('adding and changing', () => {
  it('stores the credentials encrypted and bound to their row, and never gives them back', async () => {
    const credentials = { token: TOKEN, headers: [{ name: 'X-Team', value: 'made-up-second-value' }] }
    const server = await add(remote({ credentials }))
    expect(server).toMatchObject({
      name: 'My Server',
      transport: 'http',
      credentialHeaders: ['Authorization', 'X-Team'],
      enabled: true,
      tools: [],
      lastTest: null,
      command: null,
    })
    const { credentialsEnc } = await rowOf(server.id)
    expect(JSON.parse(cipher.decrypt(credentialsEnc!, mcpBinding(server.id)))).toEqual({
      Authorization: `Bearer ${TOKEN}`,
      'X-Team': 'made-up-second-value',
    })
    expect(() => cipher.decrypt(credentialsEnc!, mcpBinding(crypto.randomUUID()))).toThrow()
    const seen = JSON.stringify([server, await list(), await test(server.id), await audit(server.id)])
    for (const secret of [TOKEN, 'made-up-second-value', credentialsEnc!]) expect(seen).not.toContain(secret)
  })

  it('tests a server and keeps its tools, and a failure keeps the old ones', async () => {
    const { id } = await add()
    const tested = await test(id)
    expect(tested.lastTest).toMatchObject({ ok: true, problem: null })
    expect(tested.tools).toEqual([
      {
        name: 'mcp__my_server__echo',
        tool: 'echo',
        label: 'Echo',
        description: 'Says it again.',
        readOnly: true,
        isNew: false,
      },
      {
        name: 'mcp__my_server__write',
        tool: 'write',
        label: 'write',
        description: 'Changes something.',
        readOnly: false,
        isNew: false,
      },
    ])
    expect(fake.seen.at(-1)!.headers.authorization).toBe(`Bearer ${TOKEN}`)

    fake.instead = (_request, response) => Boolean(response.writeHead(401).end(`wrong: ${TOKEN}`))
    const failed = await test(id)
    expect(failed.lastTest).toMatchObject({ ok: false, problem: 'The server refused the credentials (401).' })
    expect(failed.tools).toHaveLength(2)
    expect((await list()).servers).toEqual([failed])
  })

  it('changes only what is given, and forgets the test when the address or the credentials changed', async () => {
    const { id } = await add()
    await test(id)
    const change = async (input: object) =>
      McpServerSchema.parse((await admin('PATCH', `/mcp/servers/${id}`, input)).json())
    const before = await rowOf(id)
    const renamed = await change({ name: 'Other', enabled: false })
    expect(renamed).toMatchObject({ name: 'Other', enabled: false, lastTest: { ok: true } })
    expect(renamed.tools[0]!.name).toBe('mcp__other__echo')
    expect((await rowOf(id)).credentialsEnc).toBe(before.credentialsEnc)
    expect(await change({ credentials: null })).toMatchObject({ credentialHeaders: [], lastTest: null, tools: [] })
    expect((await rowOf(id)).credentialsEnc).toBeNull()

    const url = `${fake.url}/other`
    const alone = await admin('PATCH', `/mcp/servers/${id}`, { url })
    expect([alone.statusCode, alone.json().details[0].path]).toEqual([400, 'credentials'])
    expect(await change({ url, credentials: { token: TOKEN } })).toMatchObject({ url })
  })

  it('keeps the names of the tools apart', async () => {
    await add()
    const other = await add(local())
    for (const name of ['my server', 'MY-SERVER!']) {
      const response = await admin('POST', '/mcp/servers', remote({ name }))
      expect([response.statusCode, response.json().error]).toEqual([409, 'name_taken'])
    }
    expect((await admin('PATCH', `/mcp/servers/${other.id}`, { name: 'my_server' })).statusCode).toBe(409)
  })

  it('removes a server', async () => {
    const { id } = await add()
    expect((await admin('DELETE', `/mcp/servers/${id}`)).statusCode).toBe(204)
    expect((await list()).servers).toEqual([])
    expect((await admin('DELETE', `/mcp/servers/${id}`)).statusCode).toBe(404)
    expect((await admin('POST', `/mcp/servers/${id}/test`)).statusCode).toBe(404)
    expect((await admin('PATCH', '/mcp/servers/not-an-id', { enabled: false })).statusCode).toBe(404)
  })

  it('writes every change to the audit log', async () => {
    const { id } = await add()
    await admin('PATCH', `/mcp/servers/${id}`, { enabled: false })
    await admin('PATCH', `/mcp/servers/${id}`, { enabled: false })
    await admin('PATCH', `/mcp/servers/${id}`, { credentials: { token: 'made-up-new-token' } })
    await test(id)
    await admin('DELETE', `/mcp/servers/${id}`)
    const entries = await audit(id)
    expect(entries.map(({ action }) => action)).toEqual([
      'mcp_server.created',
      'mcp_server.updated',
      'mcp_server.updated',
      'mcp_server.tested',
      'mcp_server.deleted',
    ])
    expect(entries[2]!.after).toMatchObject({ credentialsReplaced: true, credentialHeaders: ['Authorization'] })
    expect(JSON.stringify(entries)).not.toMatch(/made-up/)
  })
})

describe('a local command', () => {
  it('is stored and never started', async () => {
    const server = await add(local())
    expect(server).toMatchObject({
      command: 'npx',
      args: ['-y', 'made-up-server'],
      envNames: ['MADE_UP_TOKEN'],
      url: null,
    })
    const response = await admin('POST', `/mcp/servers/${server.id}/test`)
    expect([response.statusCode, response.json().error]).toEqual([409, 'local_command'])
  })

  it('takes no secret, because everyone can read it', async () => {
    const args = ['--token', `ghp_${'a1B2'.repeat(9)}`]
    const response = await admin('POST', '/mcp/servers', local({ args }))
    expect([response.statusCode, response.json().details[0].path]).toEqual([422, 'args.1'])
    const { id } = await add(local())
    expect((await admin('PATCH', `/mcp/servers/${id}`, { args })).statusCode).toBe(422)
  })

  it.each([
    ['a path in the folder', { command: './server.sh' }],
    ['a line break', { args: ['a\nb'] }],
    ['a value of a variable', { envNames: ['TOKEN=abc'] }],
    ['an address', { url: 'https://mcp.example.com' }],
    ['credentials', { credentials: { token: 'x' } }],
  ])('refuses %s', async (_what, values) => {
    expect((await admin('POST', '/mcp/servers', local(values))).statusCode).toBe(400)
  })

  it('does not become a remote server, nor the other way round', async () => {
    const [here, there] = [await add(local()), await add()]
    expect((await admin('PATCH', `/mcp/servers/${here.id}`, { credentials: { token: 'x' } })).statusCode).toBe(400)
    expect((await admin('PATCH', `/mcp/servers/${there.id}`, { command: 'npx' })).statusCode).toBe(400)
  })
})

describe('what is refused', () => {
  it.each([
    ['a key in the address', { url: 'https://mcp.example.com/?key=1' }],
    ['a password in the address', { url: 'https://me:pw@mcp.example.com/' }],
    ['a header that belongs to the connection', { credentials: { headers: [{ name: 'Host', value: 'x' }] } }],
    ['a line break in a header', { credentials: { headers: [{ name: 'X-Key', value: 'a\r\nHost: b' }] } }],
    ['the same header twice', { credentials: { token: 'x', headers: [{ name: 'authorization', value: 'y' }] } }],
    ['no credential at all', { credentials: {} }],
    ['a command', { command: 'npx' }],
  ])('%s', async (_what, values) => {
    expect((await admin('POST', '/mcp/servers', remote(values))).statusCode).toBe(400)
  })

  it('an address on a private network, or one without encryption', async () => {
    const call = await (await strict.person(null, undefined, 'org_admin')).signIn()
    for (const url of [fake.url, 'https://10.0.0.5/mcp', 'https://mcp.internal/mcp', 'http://mcp.example.com/mcp']) {
      const response = await call('POST', '/mcp/servers', remote({ url, credentials: null }))
      expect([response.statusCode, response.json().error], url).toEqual([422, 'address_refused'])
    }
  })

  it('a credential without a key to encrypt it', async () => {
    const call = await (await strict.person(null, undefined, 'org_admin')).signIn()
    const url = 'https://mcp.example.com/mcp'
    expect((await call('POST', '/mcp/servers', remote({ url }))).statusCode).toBe(503)
    await add(remote({ url, credentials: null }), call)
    expect((await list(call)).canStoreCredentials).toBe(false)
  })
})

describe('who', () => {
  it('may see them: everyone in the organization, and nobody else', async () => {
    const { id } = await add()
    const member = await api.person('viewer')
    expect((await list(member.call)).servers.map((server) => server.id)).toEqual([id])
    const [other] = await api.db.insert(organizations).values({ name: 'Other', slug: 'other' }).returning()
    await api.db.update(mcpServers).set({ orgId: other!.id })
    expect((await list()).servers).toEqual([])
    for (const [method, path] of [
      ['PATCH', ''],
      ['DELETE', ''],
      ['POST', '/test'],
    ] as const) {
      expect(
        (await admin(method, `/mcp/servers/${id}${path}`, method === 'PATCH' ? { enabled: false } : undefined))
          .statusCode,
      ).toBe(404)
    }
    await api.db.delete(mcpServers)
    await api.db.delete(organizations).where(eq(organizations.id, other!.id))
  })

  it('may change them: organization admins, signed in to the web app', async () => {
    const { id } = await add()
    const owner = await (await api.person('owner')).signIn()
    for (const call of [owner, adminToken]) {
      const answers = [
        await call('POST', '/mcp/servers', remote({ name: 'Another' })),
        await call('PATCH', `/mcp/servers/${id}`, { enabled: false }),
        await call('POST', `/mcp/servers/${id}/test`),
        await call('DELETE', `/mcp/servers/${id}`),
      ]
      expect(answers.map(({ statusCode }) => statusCode)).toEqual([403, 403, 403, 403])
    }
    expect((await list()).servers).toMatchObject([{ enabled: true, lastTest: null }])
    expect(fake.seen).toHaveLength(0)
  })
})
