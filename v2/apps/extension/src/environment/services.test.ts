import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { createServer, type AddressInfo } from 'node:net'
import { parseEnvironment } from '@adlc/core/environment'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { forbidPort } from '../testing/ports.js'
import { isAnswering } from './computer.js'
import { Register, type EnvironmentRecord } from './register.js'
import { ServiceGroup, type GroupDeps } from './services.js'

// Windows starts a PowerShell for each question about a process.
vi.setConfig({ testTimeout: 90_000, hookTimeout: 60_000 })

/** Writes down that it ran, and answers at PORT. */
const SERVER = `
import { appendFileSync } from 'node:fs'
import { createServer } from 'node:http'
const name = process.argv[2]
appendFileSync('order', name + ' ' + (process.env.API_URL ?? '') + '\\n')
console.log(name + ' says hello')
createServer((request, response) => {
  response.statusCode = request.url === '/health' || request.url === '/' ? 200 : 404
  response.end(name)
}).listen(Number(process.env.PORT ?? process.argv[3]), '127.0.0.1')
`
let folder: TempFolder
let storage: TempFolder
let register: Register
const closers: (() => unknown)[] = []
beforeEach(async () => {
  folder = await tempFolder()
  storage = await tempFolder()
  register = new Register(storage.root)
  await folder.write('server.mjs', SERVER)
})
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
  await folder.remove()
  await storage.remove()
})

const listening = async (port = 0) => {
  const server = createServer((socket) => socket.destroy())
  await new Promise<void>((done) => server.listen(port, '127.0.0.1', done))
  const close = () => new Promise((done) => server.close(done))
  closers.push(close)
  return { port: (server.address() as AddressInfo).port, close }
}
async function freePort() {
  const { port, close } = await listening()
  await close()
  return port
}

function group(text: string, more: Partial<GroupDeps> = {}) {
  const { description, problems } = parseEnvironment(`version: 1\n${text}`)
  expect(problems).toEqual([])
  const made = new ServiceGroup(description!, {
    register,
    root: folder.root,
    onChange: async () => {},
    times: { readyMs: 20_000, settleMs: 300 },
    ...more,
  })
  closers.push(() => made.stop())
  return made
}
const movable = (name: string, port: number, more = '') => `  ${name}:
    command: node server.mjs ${name}
    port: ${port}
    health: /health
    env: { PORT: '\${port.${name}}' }
${more}`

describe('services', () => {
  it('start in their order, get the ports of each other, and stop together', async () => {
    const [api, web] = [await freePort(), await freePort()]
    const env = "env:\n  API_URL: 'http://127.0.0.1:${port.api}'\n"
    const services = group(`${env}services:\n${movable('web', web, '    after: [api]\n')}${movable('api', api)}`)
    await services.start()
    expect(services.status).toBe('running')
    expect(services.known).toEqual([
      { name: 'api', port: api, status: 'running' },
      { name: 'web', port: web, status: 'running' },
    ])
    const url = `http://127.0.0.1:${api}`
    expect(await folder.read('order')).toBe(`api ${url}\nweb ${url}\n`)
    expect(services.logOf('api')).toContain('api says hello')
    await services.stop()
    expect(services.status).toBe('stopped')
    expect([await isAnswering(api), await isAnswering(web)]).toEqual([false, false])
  })

  it('get another port when theirs is used, so that two environments run at once', async () => {
    const port = await freePort()
    const text = `services:\n${movable('api', port)}`
    const first = group(text)
    await first.start()
    const other = await tempFolder()
    closers.push(() => other.remove())
    await other.write('server.mjs', SERVER)
    const second = group(text, { root: other.root })
    await second.start()
    expect(first.known[0]!.port).toBe(port)
    expect(second.known[0]!.port).not.toBe(port)
    await second.stop()
    expect(await isAnswering(port)).toBe(true)
  })

  it('do not start when their port is used and they cannot be told another', async () => {
    const { port } = await listening()
    const services = group(`services:\n  api:\n    command: node server.mjs api ${port}\n    port: ${port}\n`)
    await expect(services.start()).rejects.toThrow(new RegExp(`Port ${port} is in use by .*process ${process.pid}`))
    expect(folder.exists('order')).toBe(false)
    await services.stop()
    // It was not started here.
    expect(await isAnswering(port)).toBe(true)
  })

  it('do not need a port that only administrators may open', async () => {
    forbidPort(81)
    const fixed = group(`services:\n  api:\n    command: node server.mjs api 81\n    port: 81\n`)
    await expect(fixed.start()).rejects.toThrow('Port 81 needs administrator rights')
    const moved = group(`services:\n${movable('api', 81)}`)
    await moved.start()
    expect(moved.known[0]!.port).toBeGreaterThanOrEqual(8_081)
  })

  it('stop again when one of them fails, and keep its log', async () => {
    const port = await freePort()
    const bad = '  web:\n    command: node -e "console.log(\'no key\'); process.exit(3)"\n    after: [api]\n'
    const services = group(`services:\n${movable('api', port)}${bad}`)
    await expect(services.start()).rejects.toThrow('web ended with code 3.')
    expect(await isAnswering(port)).toBe(false)
    expect(services.known.map(({ status }) => status)).toEqual(['stopped', 'failed'])
    expect(services.logOf('web')).toContain('no key')
    expect(services.started).toEqual([])
  })

  it('say when one ends by itself', async () => {
    const services = group('services:\n  job:\n    command: node -e "setTimeout(() => {}, 1500)"\n')
    await services.start()
    expect(services.status).toBe('running')
    await vi.waitFor(() => expect(services.status).toBe('failed'), 20_000)
  })

  it('can be stopped while they start', async () => {
    const port = await freePort()
    const services = group(`services:\n  api:\n    command: node -e "setTimeout(() => {}, 60000)"\n    port: ${port}\n`)
    const starting = services.start()
    const refused = expect(starting).rejects.toThrow('were stopped before')
    await vi.waitFor(() => expect(services.started).toHaveLength(1), 20_000)
    await services.stop()
    await refused
    expect(services.started).toEqual([])
  })
})

describe('containers', () => {
  // Stands for Docker, which no test runs. It writes down what it is asked.
  const fake = (running: string) => `#!/usr/bin/env node
const { appendFileSync } = require('node:fs')
const args = process.argv.slice(2)
appendFileSync(${JSON.stringify(folder.at('asked'))}, args.slice(3).join(' ') + '\\n')
if (args.includes('ps')) console.log('${running}')
`
  const text = 'services:\n  db:\n    compose: { file: compose.yml, service: postgres }\n'
  const asked = async () => (await folder.read('asked')).trim().split('\n')
  // A program without an ending can be started only where the first line of a file says how.
  const onUnix = it.skipIf(process.platform === 'win32')

  async function containers(running: string) {
    await folder.write('docker.cjs', fake(running))
    const { chmod } = await import('node:fs/promises')
    await chmod(folder.at('docker.cjs'), 0o755)
    return group(text, { containerProgram: folder.at('docker.cjs') })
  }

  onUnix('are started and stopped by their compose file', async () => {
    const services = await containers('redis')
    await services.start()
    expect(services.started).toEqual([
      { name: 'db', port: null, processes: [], compose: { file: folder.at('compose.yml'), service: 'postgres' } },
    ])
    await services.stop()
    expect(await asked()).toEqual(['ps --status running --services', 'up --detach --wait postgres', 'stop postgres'])
  })

  onUnix('that ran before stay as they are', async () => {
    const services = await containers('postgres')
    await services.start()
    expect(services.status).toBe('running')
    await services.stop()
    expect(await asked()).toEqual(['ps --status running --services'])
  })
})

describe('after a crash', () => {
  const sleeper = async () => {
    const child = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60000)'], {
      stdio: 'ignore',
      detached: process.platform !== 'win32',
    })
    const ended = new Promise((done) => child.once('exit', done))
    closers.push(() => (child.kill('SIGKILL'), ended))
    const known = { pid: child.pid!, start: (await register.computer.startOf(child.pid!))! }
    return { known, isRunning: () => child.exitCode === null && child.signalCode === null }
  }
  const recordOf = (more: Partial<EnvironmentRecord>): EnvironmentRecord => ({
    id: randomUUID(),
    window: { pid: 2 ** 22 + 1, start: 'gone' },
    root: folder.root,
    repository: null,
    projectKey: null,
    runId: null,
    isOwn: false,
    databaseKeys: [],
    startedAt: new Date().toISOString(),
    services: [],
    ...more,
  })
  const service = (processes: EnvironmentRecord['services'][number]['processes']) => ({
    name: 'api',
    port: null,
    processes,
    compose: null,
  })
  const never = async () => false

  it('finds what is left and stops it', async () => {
    const { known, isRunning } = await sleeper()
    await register.write(recordOf({ services: [service([known])] }))
    const [left] = await register.leftovers()
    expect(left).toMatchObject({ root: folder.root, services: [{ name: 'api', processes: [known] }] })
    expect(await register.stop(left!, never)).toBe(true)
    await vi.waitFor(() => expect(isRunning()).toBe(false))
    expect(await register.all()).toEqual([])
  })

  it('never stops a process that only has the same number', async () => {
    const { known, isRunning } = await sleeper()
    const other = { ...known, start: `${known.start}-before` }
    const record = recordOf({ services: [service([other])] })
    await register.write(record)
    // Also when it became another one after the question.
    expect(await register.stop(record, never)).toBe(true)
    expect(isRunning()).toBe(true)
    await register.write(record)
    expect(await register.leftovers()).toEqual([])
    expect(await register.all()).toEqual([])
    expect(isRunning()).toBe(true)
  })

  it('leaves alone what belongs to an open window', async () => {
    const { known } = await sleeper()
    const window = { pid: process.pid, start: (await register.computer.startOf(process.pid))! }
    await register.write(recordOf({ window, services: [service([known])] }))
    expect(await register.leftovers()).toEqual([])
    expect(await register.live()).toHaveLength(1)
  })

  it('does not stumble over a file that it cannot read', async () => {
    await storage.write(`${randomUUID()}.json`, '{ "id": ')
    await storage.write(`${randomUUID()}.json`, '{ "version": 9 }')
    expect(await register.leftovers()).toEqual([])
  })

  it('knows the program behind the port, not only the one that was started', async () => {
    const port = await freePort()
    // As npm does: a program that starts the real one.
    await folder.write(
      'starter.mjs',
      `import { spawn } from 'node:child_process'
       import { writeFileSync } from 'node:fs'
       const child = spawn(process.execPath, ['server.mjs', 'api', '${port}'], { stdio: 'inherit' })
       writeFileSync('pid', String(child.pid))
       child.on('exit', () => process.exit())`,
    )
    const services = group(`services:\n  api:\n    command: node starter.mjs\n    port: ${port}\n`)
    await services.start()
    const pids = services.started[0]!.processes.map(({ pid }) => pid)
    expect(pids).toContain(Number(await readFile(folder.at('pid'), 'utf8')))
    expect(pids).toHaveLength(2)
  })
})
