import type { McpServer } from '@adlc/contracts'
import { expect, it } from 'vitest'
import { KNOWN_SERVERS, placeOf, stateOf, testText, toNewServer, toServerChange, valuesOf } from './servers.ts'

const at = '2026-12-31T10:20:30.000Z'
const remote: McpServer = {
  id: '3f0e8a52-5b7a-4c0e-9d0f-0a1b2c3d4e5f',
  name: 'Docs',
  transport: 'http',
  url: 'https://mcp.example.com/mcp',
  credentialHeaders: ['authorization'],
  command: null,
  args: [],
  envNames: [],
  enabled: true,
  tools: [],
  lastTest: null,
  createdAt: at,
  updatedAt: at,
}
const local: McpServer = {
  ...remote,
  transport: 'stdio',
  url: null,
  credentialHeaders: [],
  command: 'npx',
  args: ['some-server', 'a b'],
  envNames: ['API_TOKEN'],
}

it('makes a remote server, with a token and headers', () => {
  const values = { ...valuesOf(), name: 'Docs', url: ' https://mcp.example.com/mcp ', token: ' secret ' }
  expect(toNewServer({ ...values, headers: 'X-Team: a:b\n\n', command: 'left over' }).input).toEqual({
    transport: 'http',
    name: 'Docs',
    url: 'https://mcp.example.com/mcp',
    credentials: { token: 'secret', headers: [{ name: 'X-Team', value: 'a:b' }] },
    enabled: true,
  })
  expect(toNewServer({ ...values, token: '' }).input).toMatchObject({ credentials: null })
})

it('makes a local command, with one argument on each line', () => {
  const values = { ...valuesOf(), transport: 'stdio' as const, name: 'Files', token: 'left over' }
  expect(toNewServer({ ...values, command: 'npx', args: 'some-server\na b\n', envNames: 'A, B' }).input).toEqual({
    transport: 'stdio',
    name: 'Files',
    command: 'npx',
    args: ['some-server', 'a b'],
    envNames: ['A', 'B'],
    enabled: true,
  })
})

it('says which field is wrong', () => {
  const wrong = (values: object) => Object.keys(toNewServer({ ...valuesOf(), ...values }).errors!).sort()
  expect(wrong({})).toEqual(['name', 'url'])
  const good = { name: 'Docs', url: 'https://mcp.example.com' }
  expect(wrong({ ...good, token: 'a b' })).toEqual(['token'])
  expect(wrong({ ...good, headers: 'no value' })).toEqual(['headers'])
  expect(wrong({ ...good, headers: 'Host: other' })).toEqual(['headers'])
  expect(wrong({ name: 'Files', transport: 'stdio', command: './here', envNames: 'A=1' })).toEqual([
    'command',
    'envNames',
  ])
})

it('sends only what was changed, and keeps the credentials unless somebody changes them', () => {
  const change = (values: object, server = remote) => toServerChange({ ...valuesOf(server), ...values }, server)
  const url = 'https://other.example.com/mcp'
  expect(valuesOf(remote)).toMatchObject({ token: '', headers: '' })
  expect(change({}).input).toEqual({})
  expect(change({ name: 'Other' }).input).toEqual({ name: 'Other' })
  expect(change({ token: 'new' }).input).toEqual({ credentials: { token: 'new', headers: [] } })
  expect(change({ forget: true }).input).toEqual({ credentials: null })
  expect(change({ url }).errors).toEqual({
    token: 'Give the token or the headers again when you change the address.',
  })
  expect(change({ url, forget: true }).input).toEqual({ url, credentials: null })
  expect(change({ url, token: 'new' }).input).toEqual({ url, credentials: { token: 'new', headers: [] } })
  expect(change({ url }, { ...remote, credentialHeaders: [] }).input).toEqual({ url, credentials: null })
  expect(change({}, local).input).toEqual({})
  expect(change({ args: 'other' }, local).input).toEqual({ args: ['other'] })
})

it('says how each server is', () => {
  const good = { at, ok: true, problem: null }
  const bad = { at, ok: false, problem: 'Docs refused the credentials.' }
  expect(stateOf({ ...remote, enabled: false, lastTest: good })).toBe('off')
  expect([null, good, bad].map((lastTest) => stateOf({ ...remote, lastTest }))).toEqual([
    'not tested',
    'works',
    'problem',
  ])
  expect(stateOf(local)).toBe('in VS Code')
  const tool = { name: 'mcp__docs__a', tool: 'a', label: 'A', description: '', readOnly: true, isNew: false }
  const tested = (tools: McpServer['tools']) => testText({ ...remote, lastTest: good, tools })
  expect(tested([tool])).toBe('Tested 2026-12-31 10:20 UTC: it works and has 1 tool.')
  expect(tested([tool, { ...tool, isNew: true }])).toContain('has 2 tools, 1 of them new.')
  expect(testText({ ...remote, lastTest: bad })).toBe('Tested 2026-12-31 10:20 UTC: Docs refused the credentials.')
  expect(testText(remote)).toContain('Nobody has tested it')
  expect(testText(local)).toContain('VS Code')
  expect(placeOf(local)).toBe('npx some-server a b')
})

it('knows servers that the API would take', () => {
  for (const { name, url, tokenUrl } of KNOWN_SERVERS) {
    expect(toNewServer({ ...valuesOf(), name, url, token: 'token' }).errors).toBeUndefined()
    expect(tokenUrl).toMatch(/^https:/)
  }
})
