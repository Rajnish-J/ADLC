import { z } from 'zod'
import type { AskAgentModelInput } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { PlatformClient } from '../platform/client.js'
import { Connection } from '../platform/connection.js'
import { CredentialStore } from '../platform/credentials.js'
import { projectWith, startPlatform, TOKEN, WEB_URL } from '../testing/platform.js'
import { FakeSecrets } from '../testing/vscode.js'
import { AgentSession } from './session.js'
import { defineTool, type AgentTool } from './tool.js'

let platform: Awaited<ReturnType<typeof startPlatform>>
let connection: Connection<PlatformClient>
let isTrusted: boolean
let asked: AskAgentModelInput[]
beforeEach(async () => {
  platform = await startPlatform()
  platform.projects[0]!.project.settings = { codeToAi: true }
  isTrusted = true
  asked = []
  const { onAgent } = platform
  platform.onAgent = (input) => {
    asked.push(input)
    return onAgent(input)
  }
  const store = new CredentialStore(new FakeSecrets())
  await store.write({ url: platform.url, webUrl: WEB_URL, token: TOKEN })
  connection = new Connection(
    store,
    ({ url, token }) => new PlatformClient(url, token),
    () => {},
  )
  await connection.reload()
})
afterEach(async () => {
  connection.dispose()
  await platform.close()
})

const start = (change: object = {}) =>
  AgentSession.start({ connection, isTrusted: () => isTrusted }, { projectKey: 'DEMO', tools: [], ...change })
const turn = (say?: string) => ({
  ...(say ? { say } : {}),
  signal: new AbortController().signal,
  approve: async () => ({ yes: true }) as const,
})
const agentCalls = () => platform.requests.filter(({ path }) => path.includes('coding-agent'))

it('asks the platform, and remembers what was said', async () => {
  const session = await start()
  expect(await session.run(turn('Hello'))).toEqual({ status: 'done', text: 'Done.' })
  await session.run(turn('And now?'))
  expect(asked[1]!.messages.map(({ content }) => content)).toEqual(['Hello', 'Done.', 'And now?'])
  expect(asked[1]!.system).toContain('You work on Demo (DEMO).')
})

it('does not start in a folder that is not trusted, and asks nobody', async () => {
  isTrusted = false
  await expect(start()).rejects.toThrow('a folder that you trust')
  expect(platform.requests).toEqual([])
  isTrusted = true
  const session = await start()
  isTrusted = false
  await expect(session.run(turn('Hello'))).rejects.toThrow('a folder that you trust')
  expect(agentCalls()).toEqual([])
})

it('says what is missing before it starts', async () => {
  await expect(start({ projectKey: 'GONE' })).rejects.toThrow('There is no project GONE')
  platform.projects[0]!.project.settings = { evidenceToAi: true }
  await expect(start()).rejects.toThrow('does not allow that code goes to an AI provider')
  platform.projects[0] = projectWith('DEMO', 'Demo', 'viewer')
  await expect(start()).rejects.toThrow('Your role in DEMO')
  platform.models = { ...platform.models, configured: false, defaultModel: null }
  platform.projects[0] = projectWith('DEMO', 'Demo', 'developer')
  platform.projects[0].project.settings = { codeToAi: true }
  await expect(start()).rejects.toThrow('No AI provider is set up')
  await expect((async () => (await start()).run(turn()))()).rejects.toThrow()
})

it('uses the model that was asked for, with its size', async () => {
  expect((await start()).model).toEqual({ id: 'small', contextWindow: 50_000 })
  expect((await start({ model: 'large' })).model).toEqual({ id: 'large', contextWindow: 400_000 })
  await expect(start({ model: 'huge' })).rejects.toThrow('does not have the model huge')
})

it('does one thing at a time', async () => {
  const session = await start()
  const first = session.run(turn('Hello'))
  await expect(session.run(turn('Also this'))).rejects.toThrow('still at work')
  expect(await first).toMatchObject({ status: 'done' })
  expect(asked).toHaveLength(1)
})

it('can go on after the platform was away, and after the sign-in ended', async () => {
  const session = await start()
  platform.isDown = true
  expect(await session.run(turn('Hello'))).toMatchObject({ status: 'failed', message: 'The database is away.' })
  platform.isDown = false
  platform.tokens.clear()
  expect(await session.run(turn())).toMatchObject({ status: 'failed', code: 'refused' })
  expect(connection.state.status).toBe('refused')
  platform.tokens.add(TOKEN)
  expect(await session.run(turn())).toMatchObject({ status: 'done' })
  expect(asked[0]!.messages).toEqual([{ role: 'user', content: 'Hello' }])
})

it('asks once for a command that was allowed for the session, and again for another one', async () => {
  let wanted: { command: string; folder: string }[] = []
  const command: AgentTool = defineTool({
    name: 'run',
    description: 'Runs a command.',
    input: z.object({ at: z.number() }),
    changes: true,
    prepare: async ({ at }) => ({
      label: 'Run',
      question: { kind: 'command', title: 'Run?', ...wanted[at]! },
      run: async () => 'ok',
    }),
  })
  const session = await start({ tools: [command] })
  const questions: string[] = []
  const ask = async (always: boolean, ...commands: typeof wanted) => {
    wanted = commands
    let hasCalled = false
    platform.onAgent = (input) => {
      asked.push(input)
      const call = { id: 'c', name: 'run', arguments: '' }
      const done = { type: 'done', model: 'small', cut: false, usage: null } as const
      if (hasCalled) return [{ type: 'text', text: 'Done.' }, done]
      hasCalled = true
      return [
        ...commands.map((_, at) => ({
          type: 'tool_call' as const,
          call: { ...call, id: `c${at}`, arguments: `{"at":${at}}` },
        })),
        done,
      ]
    }
    await session.run({
      ...turn('Go'),
      approve: async (question) => {
        if (question.kind === 'command') questions.push(`${question.folder}: ${question.command}`)
        return { yes: true, always }
      },
    })
    return questions.splice(0)
  }
  const test = { command: 'npm test', folder: '' }
  expect(await ask(false, test, test)).toEqual([': npm test', ': npm test'])
  expect(await ask(true, test, test)).toEqual([': npm test'])
  expect(await ask(false, test, { ...test, folder: 'web' }, { ...test, command: 'npm test ' })).toEqual([
    'web: npm test',
    ': npm test ',
  ])
})
