import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { stdioServer } from '../testing/stdioServer.js'
import { LocalMcpServers, type LocalServersDeps } from './localServers.js'

let folder: TempFolder
let fake: Awaited<ReturnType<typeof stdioServer>>
let root: string | null
let saved: Map<string, unknown>
let secrets: Map<string, string>
let servers: LocalMcpServers
const confirm = vi.fn<LocalServersDeps['confirm']>()
const askValue = vi.fn<LocalServersDeps['askValue']>()

function open(limits: NonNullable<LocalServersDeps['limits']> = {}): LocalMcpServers {
  servers = new LocalMcpServers({
    root: () => root,
    platform: () => 'https://adlc.example.com',
    memento: { get: (key) => saved.get(key), update: async (key, value) => void saved.set(key, value) },
    secrets: {
      get: async (key) => secrets.get(key),
      store: async (key, value) => void secrets.set(key, value),
      delete: async (key) => void secrets.delete(key),
    },
    confirm,
    askValue,
    limits,
  })
  return servers
}

beforeEach(async () => {
  folder = await tempFolder()
  fake = await stdioServer(folder)
  root = folder.root
  saved = new Map()
  secrets = new Map()
  confirm.mockReset().mockResolvedValue(true)
  askValue.mockReset().mockResolvedValue(undefined)
  open()
})
afterEach(async () => {
  vi.unstubAllEnvs()
  await servers.dispose()
  await folder.remove()
})

const isAlive = (pid: number) => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

describe('starting', () => {
  it('asks for the exact command first, and then lists and calls the tools', async () => {
    confirm.mockImplementation(async () => {
      expect(fake.starts()).toEqual([])
      return true
    })
    const server = await servers.start(fake.definition({}, 'two words', '--x'))
    const [question] = confirm.mock.calls[0]!
    expect(question).toMatchObject({ name: 'Local', folder: folder.root, envNames: [] })
    expect(question.command).toContain('"two words" --x')
    expect(server.tools).toMatchObject([{ name: 'say' }])
    expect(await server.call('say', { a: 1 })).toMatchObject({ content: [{ type: 'text', text: '{"a":1}' }] })
    expect(fake.starts()).toMatchObject([{ cwd: folder.root, args: ['two words', '--x'] }])
    await server.close()
    await vi.waitFor(() => expect(isAlive(fake.starts()[0]!.pid)).toBe(false))
  })

  it('does not happen after a no', async () => {
    confirm.mockResolvedValue(false)
    await expect(servers.start(fake.definition())).rejects.toThrow('You did not agree')
    await expect(servers.start(fake.definition())).rejects.toThrow('You did not agree')
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(fake.starts()).toEqual([])
  })

  it('asks once for the same command, and again when it changed', async () => {
    const start = async (...of: Parameters<typeof fake.definition>) =>
      (await servers.start(fake.definition(...of))).close()
    await start()
    await start()
    expect(confirm).toHaveBeenCalledTimes(1)
    await start({}, '--more')
    expect(confirm).toHaveBeenCalledTimes(2)
    askValue.mockResolvedValue('made-up-value')
    await start({ envNames: ['MADE_UP_TOKEN'] }, '--more')
    expect(confirm).toHaveBeenCalledTimes(3)
    await start({ id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a700902' })
    expect(confirm).toHaveBeenCalledTimes(4)
  })

  it('does not happen in a folder that is not trusted, and nobody is asked', async () => {
    root = null
    await expect(servers.start(fake.definition())).rejects.toThrow('only in a folder that you trust')
    expect(confirm).not.toHaveBeenCalled()
    root = folder.root
    confirm.mockImplementation(async () => {
      root = null
      return true
    })
    await expect(servers.start(fake.definition())).rejects.toThrow()
    expect(fake.starts()).toEqual([])
  })

  it('does not happen for a remote server, one that is off, or a program that is not there', async () => {
    const url = 'https://mcp.example.com/mcp'
    await expect(servers.start(fake.definition({ transport: 'http', command: null, url }))).rejects.toThrow('remote')
    await expect(servers.start(fake.definition({ enabled: false }))).rejects.toThrow('switched off')
    await expect(servers.start(fake.definition({ command: 'made-up-program' }))).rejects.toThrow('was not found')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('never takes a program of the open folder', async () => {
    const name = process.platform === 'win32' ? 'made-up-program.cmd' : 'made-up-program'
    await folder.write(name, '')
    vi.stubEnv('PATH', folder.root)
    await expect(servers.start(fake.definition({ command: 'made-up-program' }))).rejects.toThrow('was not found')
  })
})

describe('the values of variables', () => {
  const withToken = (...args: string[]) => fake.definition({ envNames: ['MADE_UP_TOKEN'] }, ...args)

  it('are asked for once, kept as a secret, and given to the server without the others of this computer', async () => {
    vi.stubEnv('ANOTHER_SECRET', 'made-up-other')
    askValue.mockResolvedValue('made-up-value')
    await (await servers.start(withToken())).close()
    await (await servers.start(withToken())).close()
    expect(askValue.mock.calls).toEqual([['Local', 'MADE_UP_TOKEN']])
    const { env } = fake.starts()[0]!
    expect(env.MADE_UP_TOKEN).toBe('made-up-value')
    expect(env).not.toHaveProperty('ANOTHER_SECRET')
    expect([...secrets.values()].join()).toContain('made-up-value')
    expect(JSON.stringify([...saved])).not.toContain('made-up-value')

    await servers.forgetValues(withToken())
    await (await servers.start(withToken())).close()
    expect(askValue).toHaveBeenCalledTimes(2)
  })

  it('that the person does not give stop the start', async () => {
    await expect(servers.start(withToken())).rejects.toThrow('Local needs a value for MADE_UP_TOKEN.')
    expect([fake.starts(), secrets.size]).toEqual([[], 0])
  })

  it('are taken out of what the server writes when it fails', async () => {
    askValue.mockResolvedValue('made-up-value')
    const failure = await servers.start(withToken('fail')).catch((error: Error) => error.message)
    expect(failure).toMatch(/^The server did not start\. It wrote: Bad token /)
    expect(failure).not.toContain('made-up-value')
  })
})

describe('a server', () => {
  it('that hangs is given up on and ended', async () => {
    await expect(open({ startMs: 1_000 }).start(fake.definition({}, 'hang'))).rejects.toThrow('did not answer in time')
    await vi.waitFor(() => expect(isAlive(fake.starts()[0]!.pid)).toBe(false))
  })

  it('that ends during a call says so', async () => {
    const server = await servers.start(fake.definition())
    await expect(server.call('end', {})).rejects.toThrow()
  })

  it('is ended with the window, with what it started', async () => {
    await servers.start(fake.definition({}, 'child'))
    const child = Number(await folder.read('child.txt'))
    await servers.dispose()
    await vi.waitFor(() => expect(isAlive(fake.starts()[0]!.pid)).toBe(false))
    if (process.platform === 'win32') await vi.waitFor(() => expect(isAlive(child)).toBe(false))
    else if (isAlive(child)) process.kill(child)
    await expect(servers.start(fake.definition())).rejects.toThrow('The folder was closed.')
  })
})
