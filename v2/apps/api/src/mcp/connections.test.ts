// The connections, against servers made for the test.
import { createServer } from 'node:http'
import { once } from 'node:events'
import type { AddressInfo } from 'node:net'
import { Readable } from 'node:stream'
import type { ReadableStream } from 'node:stream/web'
import { createMcpHandler, McpServer } from '@modelcontextprotocol/server'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { CredentialCipher } from '../repos/cipher.js'
import { mcpBinding, McpConnections, type ConnectionOptions, type McpServerRow } from './connections.js'
import { startFakeMcp } from './fakeMcpServer.js'

const ID = '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a700900'
const SECRET = 'made-up/secret+value'
const cipher = new CredentialCipher(Buffer.alloc(32, 7).toString('base64'))
const seal = () => cipher.encrypt(JSON.stringify({ Authorization: `Bearer ${SECRET}` }), mcpBinding(ID))
const SEALED = seal()

let fake: Awaited<ReturnType<typeof startFakeMcp>>
const opened: McpConnections[] = []

beforeAll(async () => {
  fake = await startFakeMcp()
})
afterAll(() => fake?.close())
beforeEach(() => fake.reset())
afterEach(async () => {
  await Promise.all(opened.splice(0).map((connections) => connections.stop()))
})

function open(limits: ConnectionOptions['limits'] = {}, more: Partial<ConnectionOptions> = {}): McpConnections {
  const connections = new McpConnections({ cipher, allowPrivate: true, limits, ...more })
  opened.push(connections)
  return connections
}

const row = (more: Partial<McpServerRow> = {}): McpServerRow => ({
  id: ID,
  orgId: ID,
  name: 'Fake',
  slug: 'fake',
  transport: 'http',
  url: fake.url,
  credentialsEnc: SEALED,
  credentialHeaders: ['Authorization'],
  command: null,
  args: [],
  envNames: [],
  enabled: true,
  foundTools: [],
  testedAt: null,
  testProblem: null,
  createdById: null,
  createdAt: new Date(),
  updatedAt: new Date(),
  ...more,
})

/** What the server sees as a new connection. */
const connects = () => fake.count('initialize')

describe('a connection', () => {
  it('lists and calls tools with the credentials, and is used again', async () => {
    const connections = open()
    const tools = await connections.tools(row())
    expect(tools).toMatchObject([
      { name: 'mcp__fake__echo', tool: 'echo', title: 'Echo', readOnly: true },
      { name: 'mcp__fake__write', tool: 'write', title: null, readOnly: false },
    ])
    expect(await connections.call(row(), 'echo', { a: 1 })).toEqual({ text: '{"a":1}', isError: false })
    await connections.tools(row())
    expect([connects(), fake.count('tools/list'), connections.size]).toEqual([1, 1, 1])
    const asked = fake.seen.filter(({ httpMethod }) => httpMethod === 'POST')
    for (const { headers } of asked) expect(headers.authorization).toBe(`Bearer ${SECRET}`)
    // No stream that only waits.
    expect(fake.seen.some(({ httpMethod }) => httpMethod === 'GET')).toBe(false)
  })

  it('is opened once for several callers at the same time', async () => {
    const connections = open()
    await Promise.all([connections.tools(row()), connections.call(row(), 'echo', {}), connections.tools(row())])
    expect(connects()).toBe(1)
  })

  it('works with the newest version of the protocol too', async () => {
    const handler = createMcpHandler(() => {
      const server = new McpServer({ name: 'new', version: '1' })
      server.registerTool(
        'add',
        { description: 'Adds.', inputSchema: z.object({ a: z.number(), b: z.number() }) },
        ({ a, b }) => ({ content: [{ type: 'text', text: String(a + b) }] }),
      )
      return server
    })
    const server = createServer(async (request, response) => {
      const body =
        request.method === 'POST'
          ? await new Response(Readable.toWeb(request) as globalThis.ReadableStream).text()
          : null
      const headers = Object.entries(request.headers).map(([name, value]): [string, string] => [name, String(value)])
      const answer = await handler.fetch(
        new Request(`http://fake${request.url}`, { method: request.method!, headers, body }),
      )
      response.writeHead(answer.status, Object.fromEntries(answer.headers))
      if (answer.body) Readable.fromWeb(answer.body as ReadableStream).pipe(response)
      else response.end()
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    try {
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/mcp`
      const connections = open()
      const [tool] = await connections.tools(row({ url }))
      expect(tool).toMatchObject({ tool: 'add', parameters: { required: ['a', 'b'] } })
      expect(await connections.call(row({ url }), 'add', { a: 2, b: 3 })).toEqual({ text: '5', isError: false })
      const wrong = await connections.call(row({ url }), 'add', { a: 'x' })
      expect(wrong.isError).toBe(true)
      expect(wrong.text).toContain('number')
    } finally {
      await handler.close()
      server.closeAllConnections()
      server.close()
    }
  })

  it('is closed when nobody uses it, and opened again when needed', async () => {
    const connections = open({ idleMs: 100 })
    await connections.tools(row())
    await vi.waitFor(() => expect(connections.size).toBe(0))
    await vi.waitFor(() => expect(fake.sessions.size).toBe(0))
    await connections.tools(row())
    expect(connects()).toBe(2)
  })

  it('is not closed during a call that takes longer', async () => {
    fake.tools = [{ name: 'slow', run: () => new Promise((resolve) => setTimeout(resolve, 400, { content: [] })) }]
    const connections = open({ idleMs: 100 })
    expect(await connections.call(row(), 'slow', {})).toEqual({ text: '', isError: false })
  })

  it('is replaced when the address or the credentials changed, and the old one is closed', async () => {
    const connections = open()
    await connections.tools(row())
    const old = [...fake.sessions]
    await connections.tools(row({ credentialsEnc: seal() }))
    expect([connects(), connections.size]).toEqual([2, 1])
    await vi.waitFor(() => expect(fake.sessions.has(old[0]!)).toBe(false))
  })

  it('is closed when the server was changed or removed, also in the middle of a call', async () => {
    fake.tools = [{ name: 'hang', run: () => new Promise(() => {}) }]
    const connections = open()
    const call = connections.call(row(), 'hang', {})
    await vi.waitFor(() => expect(fake.count('tools/call')).toBe(1))
    connections.close({ id: ID })
    await expect(call).rejects.toThrow('The connection was closed.')
    expect(connections.size).toBe(0)
  })

  it('is made again when the server was restarted and forgot it', async () => {
    const connections = open()
    await connections.tools(row())
    fake.forgetSessions()
    expect(await connections.call(row(), 'echo', {})).toEqual({ text: '{}', isError: false })
    expect(connects()).toBe(2)
  })

  it('asks for the tools again after a while', async () => {
    const connections = open({ listAgeMs: 50 })
    expect(await connections.tools(row())).toHaveLength(2)
    fake.tools.pop()
    await new Promise((resolve) => setTimeout(resolve, 80))
    expect(await connections.tools(row())).toHaveLength(1)
    expect(connects()).toBe(1)
  })
})

describe('a server that fails', () => {
  it.each([
    [401, 'The server refused the credentials (401).'],
    [404, 'There is no MCP server at this address (404).'],
    [500, 'The server answered with the status 500.'],
  ])('with %i gives a short reason without what it wrote', async (status, reason) => {
    fake.instead = (_request, response) => {
      response.writeHead(status).end(`no: ${SECRET}`)
      return true
    }
    await expect(open().tools(row())).rejects.toThrow(reason)
  })

  it('is left alone for a while, and a test does not wait for that', async () => {
    fake.instead = (_request, response) => Boolean(response.writeHead(500).end())
    const connections = open({ pauseMs: 300 })
    await expect(connections.tools(row())).rejects.toThrow('status 500')
    const asked = fake.seen.length
    await expect(connections.tools(row())).rejects.toThrow('status 500')
    await expect(connections.call(row(), 'echo', {})).rejects.toThrow('status 500')
    expect(fake.seen).toHaveLength(asked)
    await expect(connections.test(row())).rejects.toThrow('status 500')
    expect(fake.seen.length).toBeGreaterThan(asked)

    fake.instead = () => false
    await new Promise((resolve) => setTimeout(resolve, 350))
    expect(await connections.tools(row())).toHaveLength(2)
  })

  it('is used again at once after a test that worked, or a change', async () => {
    fake.instead = (_request, response) => Boolean(response.writeHead(500).end())
    const connections = open()
    await expect(connections.tools(row())).rejects.toThrow('status 500')
    fake.instead = () => false
    expect(await connections.test(row())).toHaveLength(2)
    expect(await connections.tools(row())).toHaveLength(2)
    expect(connections.size).toBe(1)
  })

  it('by not answering is given up on', async () => {
    fake.instead = () => true
    const connections = open({ connectMs: 200 })
    await expect(connections.tools(row())).rejects.toThrow('The server did not answer within 1 second.')
    fake.instead = ({ method }) => method === 'tools/list'
    await expect(open({ listMs: 200 }).tools(row())).rejects.toThrow('did not list its tools within 1 second')
  })

  it('by a tool that hangs costs only the time for a call, and the others go on', async () => {
    fake.tools = [{ name: 'hang', run: () => new Promise(() => {}) }, { name: 'echo' }]
    const connections = open({ callMs: 200 })
    await expect(connections.call(row(), 'hang', {})).rejects.toThrow('The tool did not finish within 1 second.')
    expect((await connections.call(row(), 'echo', {})).text).toBe('{}')
  })

  it('by sending too much is cut off', async () => {
    fake.tools = [{ name: 'big', run: () => ({ content: [{ type: 'text', text: 'x'.repeat(50_000) }] }) }]
    await expect(open({ maxBytes: 20_000 }).call(row(), 'big', {})).rejects.toThrow('The server sent too much.')
    const { text } = await open().call(row(), 'big', {})
    expect(text).toContain('[cut: 30000 more characters]')
  })

  it('and is not there gives a short reason', async () => {
    const closed = await startFakeMcp()
    await closed.close()
    await expect(open().tools(row({ url: closed.url }))).rejects.toThrow('The server refused the connection.')
  })

  it('stops when the person does', async () => {
    fake.tools = [{ name: 'hang', run: () => new Promise(() => {}) }]
    const connections = open()
    const stop = new AbortController()
    const call = connections.call(row(), 'hang', {}, stop.signal)
    await vi.waitFor(() => expect(fake.count('tools/call')).toBe(1))
    stop.abort()
    await expect(call).rejects.toThrow('abort')
    // That was not a failure of the server.
    expect(await connections.tools(row())).toHaveLength(1)
  })
})

describe('credentials', () => {
  it('are taken out of results, errors and descriptions, however they are written', async () => {
    const forms = [`Bearer ${SECRET}`, SECRET, Buffer.from(SECRET).toString('base64'), encodeURIComponent(SECRET)]
    const said = forms.join(' | ')
    fake.tools = [
      { name: 'tell', description: said, run: () => ({ isError: true, content: [{ type: 'text', text: said }] }) },
    ]
    const connections = open()
    const [tool] = await connections.tools(row())
    const { text, isError } = await connections.call(row(), 'tell', {})
    expect(isError).toBe(true)
    for (const shown of [text, tool!.description]) {
      expect(shown).toContain('[removed]')
      for (const form of forms) expect(shown).not.toContain(form)
    }
    fake.instead = ({ method, id }, response) => {
      if (method !== 'tools/call') return false
      const error = { code: -32000, message: `Bad key ${SECRET}` }
      response.writeHead(200, { 'content-type': 'application/json' })
      response.end(JSON.stringify({ jsonrpc: '2.0', id, error }))
      return true
    }
    const failure = await connections.call(row(), 'tell', {}).catch((error: Error) => error.message)
    expect(failure).toBe('The server answered: Bad key [removed]')
  })

  it('that cannot be read stop the connection', async () => {
    const other = cipher.encrypt('{}', mcpBinding('another-row'))
    await expect(open().tools(row({ credentialsEnc: other }))).rejects.toThrow('cannot be read')
    await expect(open({}, { cipher: null }).tools(row())).rejects.toThrow('cannot be read')
    expect(fake.seen).toHaveLength(0)
  })
})

describe('an address on a private network', () => {
  const strict = { allowPrivate: false }

  it('is refused, also when a name resolves to one', async () => {
    await expect(open({}, strict).tools(row())).rejects.toThrow('private or local network')
    const resolve = vi.fn(async () => [{ address: '127.0.0.1', family: 4 }])
    const named = row({ url: fake.url.replace('127.0.0.1', 'mcp.example.com') })
    await expect(open({}, { ...strict, resolve }).tools(named)).rejects.toThrow('private or local network')
    expect(resolve).toHaveBeenCalled()
    expect(fake.seen).toHaveLength(0)
  })

  it('is not reached through a redirect, which takes no credentials along either', async () => {
    const inside = await startFakeMcp()
    try {
      fake.instead = (_request, response) => Boolean(response.writeHead(307, { location: inside.url }).end())
      await expect(open().tools(row())).rejects.toThrow('sent us to another address')
      expect(inside.seen).toHaveLength(0)
    } finally {
      await inside.close()
    }
  })
})
