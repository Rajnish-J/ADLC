import { createServer, type AddressInfo } from 'node:net'
import { CheckItemSchema, type CheckItem } from '@adlc/contracts'
import { parseEnvironment } from '@adlc/core/environment'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { WorkFolder } from '../runs/folder.js'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { forbidPort } from '../testing/ports.js'
import { checkEnvironment, worksIn } from './check.js'
import { Computer } from './computer.js'

vi.setConfig({ testTimeout: 60_000 })

const SECRET = 'marked-value-4711'
let folder: TempFolder
const closers: (() => unknown)[] = []
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(async () => {
  for (const close of closers.splice(0)) await close()
  await folder.remove()
})

async function listening(): Promise<number> {
  const server = createServer((socket) => socket.destroy())
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  closers.push(() => new Promise((done) => server.close(done)))
  return (server.address() as AddressInfo).port
}

/** What the check says about each thing, by name. */
async function check(text: string, more: object = {}): Promise<Record<string, CheckItem>> {
  const { description, problems } = parseEnvironment(`version: 1\n${text}`)
  expect(problems).toEqual([])
  const items = await checkEnvironment(description!, { folder: new WorkFolder(folder.root), ...more })
  for (const item of items) CheckItemSchema.parse(item)
  return Object.fromEntries(items.map((item) => [item.name, item]))
}

it('compares the versions of tools', async () => {
  const found = await check(`tools:\n  node: ">=18"\n  git: "*"\n  npm: "<2"\n`)
  expect(found.node).toMatchObject({ status: 'ok', detail: `${process.versions.node}, wanted: >=18` })
  expect(found.git).toMatchObject({ status: 'ok' })
  expect(found.npm).toMatchObject({ status: 'problem', fix: 'Install a version of npm that fits <2.' })
})

it('says that a tool is not there', async () => {
  // Nothing is found without a path.
  const found = await check('tools:\n  bun: ">=1"\n', {
    env: { PATH: folder.root, SystemRoot: process.env.SystemRoot },
  })
  expect(found.bun).toMatchObject({ status: 'missing', detail: 'Not found, wanted: >=1' })
})

it('compares installed packages with the lock file', async () => {
  const lock = (version: string) =>
    JSON.stringify({
      packages: {
        '': {},
        'apps/web': {},
        'node_modules/zod': { version },
        'node_modules/web': { link: true },
        'node_modules/only-mac': { version: '1.0.0', optional: true },
      },
    })
  const text = 'packages:\n  - manager: npm\n  - manager: uv\n    folder: services/api\n'
  expect((await check(text))['package-lock.json']).toMatchObject({ detail: 'The lock file is not there' })
  await folder.write('package-lock.json', lock('4.0.0'))
  await folder.write('services/api/uv.lock', '')
  const missing = await check(text)
  expect(missing['package-lock.json']).toMatchObject({ status: 'missing', fix: expect.stringContaining('npm ci') })
  expect(missing['services/api/uv.lock']).toMatchObject({
    status: 'missing',
    fix: 'Run "uv sync --locked" in services/api.',
  })
  await folder.write('node_modules/.package-lock.json', lock('3.0.0'))
  expect((await check(text))['package-lock.json']).toMatchObject({ status: 'problem', detail: '1 package differs' })
  await folder.write('node_modules/.package-lock.json', lock('4.0.0'))
  expect((await check(text))['package-lock.json']).toMatchObject({ status: 'ok' })
})

it('looks for the names of variables, and never says a value', async () => {
  await folder.write('.env', `SET=${SECRET}\nEMPTY=\nDATABASE_URL=postgres://ada:${SECRET}@127.0.0.1:1/${SECRET}\n`)
  await folder.write('.env.example', 'MISSING=\n')
  const found = await check(
    `envFiles: [.env]
variables:
  SET: {}
  EMPTY: {}
  MISSING: {}
  REAL: {}
  MAYBE: { required: false }
  DATABASE_URL: { database: true }
`,
    { env: { REAL: SECRET } },
  )
  const items = Object.values(found)
  expect(Object.fromEntries(items.map(({ name, status }) => [name, status]))).toEqual({
    SET: 'ok',
    EMPTY: 'missing',
    MISSING: 'missing',
    REAL: 'ok',
    MAYBE: 'note',
    DATABASE_URL: 'ok',
    'Database of DATABASE_URL': 'problem',
  })
  expect(found.MISSING?.fix).toBe('Add it to .env. .env.example explains it.')
  expect(JSON.stringify(items)).not.toContain(SECRET)
  expect(JSON.stringify(items)).not.toContain('127.0.0.1')
})

const service = (port: number, more = '') =>
  `services:\n  api:\n    command: node server.mjs\n    port: ${port}\n${more}`

it('names the program that uses a port, and what can be done', async () => {
  const port = await listening()
  const fixed = await check(service(port))
  expect(fixed.api).toMatchObject({
    kind: 'port',
    status: 'problem',
    detail: expect.stringMatching(new RegExp(`^Port ${port} is in use by ".*node.*", since`, 'i')),
    fix: expect.stringContaining(`process ${process.pid}`),
  })
  const movable = await check(service(port, `    env:\n      PORT: \${port.api}\n`))
  expect(movable.api).toMatchObject({ kind: 'port', status: 'note', detail: expect.stringContaining('another port') })
})

it('says when a port needs rights, and not that a program uses it', async () => {
  forbidPort(81)
  expect((await check(service(81))).api).toEqual({
    kind: 'port',
    name: 'api',
    status: 'problem',
    detail: 'Port 81 needs administrator rights',
    fix: 'Give api a port from 1024 on that nobody uses, such as 8081.',
  })
  const movable = await check(service(81, `    env:\n      PORT: \${port.api}\n`))
  expect(movable.api).toMatchObject({ kind: 'port', status: 'note', detail: expect.stringContaining('another port') })
})

it('says that a service runs when its program works in this folder', async () => {
  const port = await listening()
  const computer = new Computer()
  computer.holderOf = async () => ({ pid: 1, name: 'node', since: null, folder: folder.at('api') })
  expect((await check(service(port), { computer })).api).toMatchObject({ kind: 'service', status: 'ok' })
  const unhealthy = await check(service(port, '    health: /health\n'), { computer })
  expect(unhealthy.api).toMatchObject({ kind: 'service', status: 'problem' })
})

it('does not take a folder with a similar name for the same one', () => {
  const holder = (path: string) => ({ pid: 1, name: 'node', since: null, folder: path })
  expect(worksIn(holder('/work/shop/api'), '/work/shop')).toBe(true)
  expect(worksIn(holder('/work/shop'), '/work/shop')).toBe(true)
  expect(worksIn(holder('/work/shop/..data'), '/work/shop')).toBe(true)
  expect(worksIn(holder('/work/shop-2'), '/work/shop')).toBe(false)
  expect(worksIn(holder('/work'), '/work/shop')).toBe(false)
  expect(worksIn(null, '/work/shop')).toBe(false)
})
