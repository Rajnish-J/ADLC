// MCP servers, without React: the known ones, and what the form sends.
import {
  CreateMcpServerInputSchema,
  UpdateMcpServerInputSchema,
  type CreateMcpServerInput,
  type McpServer,
  type McpTransport,
  type UpdateMcpServerInput,
} from '@adlc/contracts'
import { changedOnly, errorsOf, listOf, type FormResult } from '../../../../lib/forms.ts'
import { minute } from '../../../../lib/format.ts'

/** A server that the guided setup knows. Another one is another entry in this list. */
export interface KnownServer {
  name: string
  description: string
  /** What people can do with it. */
  uses: string[]
  url: string
  /** Where a token is made, and what it has to allow. */
  tokenUrl: string
  tokenHint: string
}

export const KNOWN_SERVERS: KnownServer[] = [
  {
    name: 'GitHub',
    description: 'Repositories, issues and pull requests.',
    uses: [
      'Search code, read files and look through repositories',
      'Read, open and comment on issues and pull requests',
      'Never more than the token allows',
    ],
    url: 'https://api.githubcopilot.com/mcp/',
    tokenUrl: 'https://github.com/settings/personal-access-tokens/new',
    tokenHint:
      'Pick the repositories it may see. Contents, Issues and Pull requests are enough, and read access if chats should change nothing.',
  },
]

export interface ServerValues {
  transport: McpTransport
  name: string
  url: string
  token: string
  /** One `Name: value` on each line. */
  headers: string
  /** Of a stored server: takes its credentials away. */
  forget: boolean
  command: string
  /** One on each line, so that an argument can hold a space. */
  args: string
  /** Separated by commas. */
  envNames: string
}

export const valuesOf = (server?: McpServer): ServerValues => ({
  transport: server?.transport ?? 'http',
  name: server?.name ?? '',
  url: server?.url ?? '',
  // The stored credentials never come to the browser.
  token: '',
  headers: '',
  forget: false,
  command: server?.command ?? '',
  args: server?.args.join('\n') ?? '',
  envNames: server?.envNames.join(', ') ?? '',
})

const MESSAGES: Record<keyof ServerValues, string> = {
  transport: 'Pick what it is.',
  name: 'Give it a name of up to 60 characters, with a letter from a to z or a digit.',
  url: 'Give an address that starts with https://, without a user name, and without anything after a ? or #.',
  token: 'Paste the whole token. It has no spaces.',
  headers: 'Write each header on its own line, such as X-Api-Key: value. Some names cannot be used.',
  forget: '',
  command: 'Give the name of a program, such as npx, or its full path.',
  args: 'Write up to 50 arguments, each on its own line.',
  envNames: 'Name each variable once, without its value, such as API_TOKEN.',
}

const linesOf = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)

function credentialsOf({ token, headers }: ServerValues) {
  const list = linesOf(headers).map((line) => {
    const at = line.indexOf(':')
    return at === -1 ? { name: line, value: '' } : { name: line.slice(0, at).trim(), value: line.slice(at + 1).trim() }
  })
  if (!token.trim() && list.length === 0) return null
  return { ...(token.trim() && { token: token.trim() }), headers: list }
}

/** An issue with the credentials belongs to the field that they were typed in. */
function problems(issues: readonly { path: readonly PropertyKey[] }[]) {
  const placed = issues.map(({ path }) => ({
    path: path[0] === 'credentials' ? [path[1] === 'token' ? 'token' : 'headers'] : path,
  }))
  return { errors: errorsOf<ServerValues>(placed, MESSAGES) }
}

const commandOf = ({ command, args, envNames }: ServerValues) => ({
  command: command.trim(),
  args: linesOf(args),
  envNames: listOf(envNames),
})

export function toNewServer(values: ServerValues): FormResult<ServerValues, CreateMcpServerInput> {
  const { transport, name, url } = values
  const fields = transport === 'http' ? { url: url.trim(), credentials: credentialsOf(values) } : commandOf(values)
  const { data, error } = CreateMcpServerInputSchema.safeParse({ transport, name, ...fields })
  return data ? { input: data } : problems(error.issues)
}

/** Only what is different. Without new credentials the stored ones stay, except for a new address. */
export function toServerChange(
  values: ServerValues,
  server: McpServer,
): FormResult<ServerValues, UpdateMcpServerInput> {
  const isHttp = server.transport === 'http'
  const next = { name: values.name.trim(), ...(isHttp ? { url: values.url.trim() } : commandOf(values)) }
  const given = isHttp ? credentialsOf(values) : null
  const changed: UpdateMcpServerInput = changedOnly(next, server)
  const hasNone = server.credentialHeaders.length === 0
  if (given) changed.credentials = given
  else if (isHttp && (values.forget ? !hasNone : hasNone && changed.url !== undefined)) changed.credentials = null
  if (changed.url !== undefined && changed.credentials === undefined) {
    return { errors: { token: 'Give the token or the headers again when you change the address.' } }
  }
  const { data, error } = UpdateMcpServerInputSchema.safeParse(changed)
  return data ? { input: data } : problems(error.issues)
}

export type ServerState = 'off' | 'in VS Code' | 'not tested' | 'works' | 'problem'

export function stateOf({ enabled, transport, lastTest }: Pick<McpServer, 'enabled' | 'transport' | 'lastTest'>) {
  const state: ServerState = !enabled
    ? 'off'
    : transport === 'stdio'
      ? 'in VS Code'
      : !lastTest
        ? 'not tested'
        : lastTest.ok
          ? 'works'
          : 'problem'
  return state
}

/** What came out of the last test, as a sentence. */
export function testText({ transport, lastTest, tools }: Pick<McpServer, 'transport' | 'lastTest' | 'tools'>): string {
  if (transport === 'stdio') return 'Each person tests it in VS Code, with ADLC: Test Local MCP Server.'
  if (!lastTest) return 'Nobody has tested it yet. Chats cannot use it before.'
  const { at, ok, problem } = lastTest
  const fresh = tools.filter(({ isNew }) => isNew).length
  const found = `${tools.length} ${tools.length === 1 ? 'tool' : 'tools'}${fresh ? `, ${fresh} of them new` : ''}`
  return ok ? `Tested ${minute(at)}: it works and has ${found}.` : `Tested ${minute(at)}: ${problem}`
}

/** Where it is, without the credentials. */
export const placeOf = ({ url, command, args }: Pick<McpServer, 'url' | 'command' | 'args'>) =>
  url ?? [command, ...args].join(' ')
