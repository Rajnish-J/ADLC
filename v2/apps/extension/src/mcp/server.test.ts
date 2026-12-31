import { createConnection } from 'node:net'
import { networkInterfaces } from 'node:os'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { callTool, NEW_PROTOCOL, OLD_PROTOCOL, rawStatus, rpc } from '../testing/mcpClient.js'
import { LoopbackServer, type Door } from './server.js'
import { ANSWER_MAX, limited, TOOLS, toolGroupsOf, toolServer, type ToolActions } from './tools.js'

const ID = '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f11'
const actions = () =>
  ({
    nextStep: vi.fn(async () => 'your step'),
    submitPlan: vi.fn(async () => 'planned'),
    completeStep: vi.fn(async () => 'done'),
    searchMemory: vi.fn(async () => 'found'),
    addMemory: vi.fn(async () => 'kept'),
    runTests: vi.fn(async () => 'tested'),
    diagnoseFailure: vi.fn(async () => 'the cause'),
    failureTimeline: vi.fn(async () => 'in order'),
    getEvidence: vi.fn(async () => 'in full'),
    getContext: vi.fn(async () => 'the code'),
    findCode: vi.fn(async () => 'a place'),
    getDependencies: vi.fn(async () => 'who uses it'),
    runHistory: vi.fn(async () => 'tried before'),
    checkEnvironment: vi.fn(async () => 'ready'),
    startServices: vi.fn(async () => 'they run'),
    getServiceLogs: vi.fn(async () => 'the log'),
  }) satisfies ToolActions
const explain = (error: unknown) => `Explained: ${(error as Error).message}`

let server: LoopbackServer
let doors: Door[]
const open = async (tools: ToolActions = actions(), onHook?: (input: unknown) => object | undefined) => {
  const door = await server.open({
    mcpServer: () => toolServer(tools, '1.0.0', explain),
    ...(onHook ? { onHook } : {}),
  })
  doors.push(door)
  return door
}
beforeEach(() => {
  server = new LoopbackServer()
  doors = []
})
afterEach(async () => {
  await Promise.all(doors.map((door) => door.close()))
})

const canConnect = (host: string, port: number) =>
  new Promise<boolean>((resolve) => {
    const socket = createConnection({ host, port, timeout: 1_000 })
    const done = (result: boolean) => {
      socket.destroy()
      resolve(result)
    }
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
    socket.once('timeout', () => done(false))
  })

describe('who can reach it', () => {
  it('listens on the loopback address only', async () => {
    const { mcpUrl } = await open()
    const { hostname, port } = new URL(mcpUrl)
    expect(hostname).toBe('127.0.0.1')
    expect(await canConnect('127.0.0.1', Number(port))).toBe(true)
    const others = Object.values(networkInterfaces())
      .flatMap((addresses) => addresses ?? [])
      .filter(({ internal, family }) => !internal && family === 'IPv4')
    for (const { address } of others) expect(await canConnect(address, Number(port))).toBe(false)
    expect(await canConnect('::1', Number(port))).toBe(false)
  })

  it('refuses a request without the secret, or with another one', async () => {
    const tools = actions()
    const { mcpUrl, hooksUrl, token } = await open(tools, vi.fn())
    for (const url of [mcpUrl, hooksUrl]) {
      expect(await rawStatus(url, {})).toBe(401)
      expect(await rawStatus(url, { authorization: 'Bearer wrong' })).toBe(401)
      expect(await rawStatus(url, { authorization: `Basic ${token}` })).toBe(401)
    }
    expect(tools.nextStep).not.toHaveBeenCalled()
  })

  it('refuses web pages, and names that lead to this computer', async () => {
    const { mcpUrl, token } = await open()
    const { port } = new URL(mcpUrl)
    const authorization = `Bearer ${token}`
    for (const origin of ['https://example.com', `http://127.0.0.1:${port}`, 'null']) {
      expect(await rawStatus(mcpUrl, { authorization, origin })).toBe(403)
    }
    for (const host of ['example.com', `example.com:${port}`, `localhost:${port}`]) {
      expect(await rawStatus(mcpUrl, { authorization, host })).toBe(403)
    }
  })

  it('refuses other addresses, large requests and hooks nobody listens to', async () => {
    const { mcpUrl, hooksUrl, token } = await open()
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' }
    expect(await rawStatus(mcpUrl.replace('/mcp', '/other'), headers)).toBe(404)
    expect(await rawStatus(hooksUrl, headers)).toBe(404)
    expect(await rawStatus(mcpUrl, headers, JSON.stringify('x'.repeat(1024 * 1024)))).toBe(413)
  })

  it('gives every door its own secret, and forgets it when the door closes', async () => {
    const [first, second] = [await open(), await open()]
    expect(first.token).not.toBe(second.token)
    expect(first.mcpUrl).toBe(second.mcpUrl)
    await first.close()
    expect(await rawStatus(first.mcpUrl, { authorization: `Bearer ${first.token}` })).toBe(401)
    expect(await callTool(second, TOOLS.nextStep)).toEqual({ text: 'your step', isError: false })
    await second.close()
    expect(await canConnect('127.0.0.1', Number(new URL(first.mcpUrl).port))).toBe(false)
    // And again for the next run.
    expect((await callTool(await open(), TOOLS.nextStep)).text).toBe('your step')
  })
})

describe.each([OLD_PROTOCOL, NEW_PROTOCOL])('the tools, with protocol %s', (protocol) => {
  it('lists the tools of the default groups', async () => {
    const { result } = await rpc(await open(), 'tools/list', {}, { protocol })
    expect(result!.tools!.map(({ name }) => name).sort()).toEqual([
      TOOLS.addMemory,
      TOOLS.completeStep,
      TOOLS.nextStep,
      TOOLS.searchMemory,
      TOOLS.submitPlan,
    ])
  })

  it('passes on what a harness hands in', async () => {
    const tools = actions()
    const door = await open(tools)
    const call = (name: string, args: Record<string, unknown>) => callTool(door, name, args, { protocol })
    expect(await call(TOOLS.submitPlan, { assignmentId: ID, plan: ' 1. Look ' })).toEqual({
      text: 'planned',
      isError: false,
    })
    expect(tools.submitPlan).toHaveBeenCalledExactlyOnceWith(ID, '1. Look')
    const step = { assignmentId: ID, summary: 'Fixed.', skillsUsed: ['tdd'], changedFiles: ['a.ts'] }
    await call(TOOLS.completeStep, step)
    expect(tools.completeStep).toHaveBeenCalledExactlyOnceWith(step)
    await call(TOOLS.searchMemory, { query: 'cache' })
    expect(tools.searchMemory).toHaveBeenCalledExactlyOnceWith('cache', 8)
    await call(TOOLS.addMemory, { title: 'Cache', content: 'It is slow.' })
    expect(tools.addMemory).toHaveBeenCalledExactlyOnceWith({
      title: 'Cache',
      content: 'It is slow.',
      kind: 'learning',
    })
  })

  it('explains to the harness what went wrong', async () => {
    const door = await open({ ...actions(), submitPlan: () => Promise.reject(new Error('Not now.')) })
    const answer = await callTool(door, TOOLS.submitPlan, { assignmentId: ID, plan: 'x' }, { protocol })
    expect(answer).toEqual({ text: 'Explained: Not now.', isError: true })
  })

  it('does not take input that makes no sense', async () => {
    const tools = actions()
    const door = await open(tools)
    const bad = await rpc(
      door,
      'tools/call',
      { name: TOOLS.submitPlan, arguments: { assignmentId: '../x', plan: 'x' } },
      { protocol },
    )
    expect(bad.error ?? bad.result?.isError).toBeTruthy()
    expect(tools.submitPlan).not.toHaveBeenCalled()
  })

  it('stops waiting for a step when the harness goes away', async () => {
    let signal: AbortSignal | undefined
    const door = await open({
      ...actions(),
      nextStep: (given) => {
        signal = given
        return new Promise((resolve) => given.addEventListener('abort', () => resolve('gone')))
      },
    })
    const leave = new AbortController()
    const call = callTool(door, TOOLS.nextStep, {}, { protocol, signal: leave.signal })
    await vi.waitFor(() => expect(signal).toBeDefined())
    leave.abort()
    await expect(call).rejects.toThrow()
    await vi.waitFor(() => expect(signal!.aborted).toBe(true))
  })
})

describe('the groups of tools', () => {
  it('has the tools of the wanted groups and no others', async () => {
    const door = await server.open({ mcpServer: () => toolServer(actions(), '1.0.0', explain, ['run']) })
    doors.push(door)
    const { result } = await rpc(door, 'tools/list')
    const run = [TOOLS.completeStep, TOOLS.nextStep, TOOLS.submitPlan]
    expect(result!.tools!.map(({ name }) => name).sort()).toEqual(run)
    const missing = await rpc(door, 'tools/call', { name: TOOLS.searchMemory, arguments: { query: 'x' } })
    expect(missing.error ?? missing.result?.isError).toBeTruthy()
  })

  it('has the tools for tests in a step that needs them', async () => {
    const tools = actions()
    const door = await server.open({ mcpServer: () => toolServer(tools, '1.0.0', explain, ['run', 'debug']) })
    doors.push(door)
    const call = async (name: string, input: Record<string, unknown>) => (await callTool(door, name, input)).text
    expect(await call(TOOLS.runTests, { files: ['a.test.ts'] })).toBe('tested')
    expect(tools.runTests).toHaveBeenCalledWith({ files: ['a.test.ts'] }, expect.any(AbortSignal))
    expect(await call(TOOLS.diagnoseFailure, { sessionId: ID })).toBe('the cause')
    expect(tools.diagnoseFailure).toHaveBeenCalledWith(ID, expect.any(AbortSignal))
    expect(await call(TOOLS.failureTimeline, {})).toBe('in order')
    expect(await call(TOOLS.getEvidence, { number: 2 })).toBe('in full')
    expect(tools.getEvidence).toHaveBeenCalledWith(2, undefined)
    const bad = await rpc(door, 'tools/call', { name: TOOLS.getEvidence, arguments: { number: 0 } })
    expect(bad.error ?? bad.result?.isError).toBeTruthy()
  })

  it('has the tools for the environment in a step that gets them', async () => {
    const tools = actions()
    const door = await server.open({ mcpServer: () => toolServer(tools, '1.0.0', explain, ['run', 'environment']) })
    doors.push(door)
    const call = async (name: string, input: Record<string, unknown>) => (await callTool(door, name, input)).text
    expect(await call(TOOLS.checkEnvironment, {})).toBe('ready')
    expect(await call(TOOLS.startServices, {})).toBe('they run')
    expect(await call(TOOLS.serviceLogs, { name: 'api' })).toBe('the log')
    expect(tools.getServiceLogs).toHaveBeenCalledWith('api')
  })

  it('has the tools for code in a step with context', async () => {
    const tools = actions()
    const door = await server.open({ mcpServer: () => toolServer(tools, '1.0.0', explain, ['run', 'context']) })
    doors.push(door)
    const call = async (name: string, input: Record<string, unknown>) => (await callTool(door, name, input)).text
    expect(await call(TOOLS.getContext, { task: 'Retry payments' })).toBe('the code')
    expect(tools.getContext).toHaveBeenCalledWith({ task: 'Retry payments', budget: 4_000 })
    expect(await call(TOOLS.findCode, { query: 'charge' })).toBe('a place')
    expect(tools.findCode).toHaveBeenCalledWith('charge', 10)
    expect(await call(TOOLS.getDependencies, { path: 'a.ts', symbol: 'A.b' })).toBe('who uses it')
    expect(tools.getDependencies).toHaveBeenCalledWith('a.ts', 'A.b')
    for (const budget of [999, 10_001]) {
      const bad = await rpc(door, 'tools/call', { name: TOOLS.getContext, arguments: { task: 'x', budget } })
      expect(bad.error ?? bad.result?.isError).toBeTruthy()
    }
  })

  it('tells what was tried before in a step that has something before it', async () => {
    const door = await server.open({ mcpServer: () => toolServer(actions(), '1.0.0', explain, ['run', 'recordings']) })
    doors.push(door)
    expect((await callTool(door, TOOLS.runHistory)).text).toBe('tried before')
  })

  it('always has the run, and leaves out what it does not know', () => {
    expect(toolGroupsOf(undefined)).toEqual(['run', 'memory'])
    expect(toolGroupsOf([])).toEqual(['run'])
    expect(toolGroupsOf(['memory', 'from-a-newer-platform'])).toEqual(['run', 'memory'])
  })

  it('tells a harness that listens that the list changed', async () => {
    const door = await open()
    const { mcpUrl, token } = door
    const leave = new AbortController()
    const response = await fetch(mcpUrl, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': NEW_PROTOCOL,
        'mcp-method': 'subscriptions/listen',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'subscriptions/listen',
        params: {
          notifications: { toolsListChanged: true },
          _meta: {
            'io.modelcontextprotocol/protocolVersion': NEW_PROTOCOL,
            'io.modelcontextprotocol/clientInfo': { name: 'test', version: '1' },
            'io.modelcontextprotocol/clientCapabilities': {},
          },
        },
      }),
      signal: leave.signal,
    })
    const reader = response.body!.pipeThrough(new TextDecoderStream()).getReader()
    let seen = (await reader.read()).value ?? ''
    expect(seen).not.toContain('notifications/tools/list_changed')
    door.toolsChanged()
    while (!seen.includes('notifications/tools/list_changed')) {
      const { value, done } = await reader.read()
      if (done) throw new Error(`The stream ended: ${seen}`)
      seen += value
    }
    leave.abort()
  })
})

it('cuts an answer that is too long, and says how to get the rest', () => {
  expect(limited('short', 'Ask again.')).toBe('short')
  const cut = limited('x'.repeat(ANSWER_MAX + 1), 'Ask again.')
  expect(cut).toHaveLength(ANSWER_MAX)
  expect(cut).toMatch(/x\n\n\[Cut here: the answer has 30001 characters\. Ask again\.\]$/)
  // Half an emoji is not a character. With the u flag, only a half alone matches.
  const HALF = /[\uD800-\uDFFF]/u
  expect(limited('😀'.repeat(100), '', 100)).not.toMatch(HALF)
  expect(limited(`x${'😀'.repeat(100)}`, '', 100)).not.toMatch(HALF)
})

describe('hooks', () => {
  it('takes what a hook reports, and has no opinion on it', async () => {
    const onHook = vi.fn()
    const { hooksUrl, token } = await open(actions(), onHook)
    const send = (body: string) =>
      fetch(hooksUrl, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body })
    const answer = await send('{"hook_event_name":"Stop"}')
    expect([answer.status, await answer.json()]).toEqual([200, {}])
    expect(onHook).toHaveBeenCalledExactlyOnceWith({ hook_event_name: 'Stop' })
    onHook.mockReturnValueOnce({ hookSpecificOutput: { permissionDecision: 'deny' } })
    const refused = await send('{"hook_event_name":"PreToolUse"}')
    expect(await refused.json()).toEqual({ hookSpecificOutput: { permissionDecision: 'deny' } })
    expect((await send('{')).status).toBe(400)
    // A hook repeats whole files.
    expect((await send(JSON.stringify('x'.repeat(2 * 1024 * 1024)))).status).toBe(200)
    expect(await rawStatus(hooksUrl, { authorization: `Bearer ${token}` }, '', 'GET')).toBe(405)
  })
})
