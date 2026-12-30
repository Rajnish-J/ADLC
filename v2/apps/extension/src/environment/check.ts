// Whether this computer has what the project needs. It only looks: it changes nothing, and runs no command of the
// repository, so it needs no yes. The programs that it asks for their version are a closed list.
import { isAbsolute, relative } from 'node:path'
import type { CheckItem } from '@adlc/contracts'
import {
  canMove,
  isInRange,
  LOCK_FILES,
  versionIn,
  withPorts,
  type EnvironmentDescription,
  type PackageManager,
  type ToolName,
} from '@adlc/core/environment'
import { cleanEnv, launchOf } from '../debug/command.js'
import { Output, start, untilEnd } from '../debug/process.js'
import { isHealthy } from '../debug/server.js'
import type { WorkFolder } from '../runs/folder.js'
import { Computer, forbiddenText, isAnswering, stateOfPort, type PortHolder } from './computer.js'
import { LocalVariables } from './variables.js'

const VERSION_MS = 15_000

/** What the services do that ADLC started in this folder. */
export interface KnownService {
  name: string
  port: number | null
  status: 'starting' | 'running' | 'failed' | 'stopped'
}

export interface CheckDeps {
  folder: WorkFolder
  /** Those that ADLC started here. */
  services?: readonly KnownService[]
  env?: NodeJS.ProcessEnv
  computer?: Computer
}

type Item = CheckItem
const item = (
  kind: Item['kind'],
  name: string,
  status: Item['status'],
  detail: string | null,
  fix: string | null = null,
): Item => ({ kind, name, status, detail, fix })

export async function checkEnvironment(description: EnvironmentDescription, deps: CheckDeps): Promise<CheckItem[]> {
  const values = await LocalVariables.read(deps.folder, description, deps.env)
  const parts = await Promise.all([
    Promise.all(description.tools.map((tool) => checkTool(tool, deps))),
    Promise.all(description.packages.map((one) => checkPackages(one, deps.folder))),
    checkVariables(description, values, deps.folder),
    Promise.all(description.variables.filter(({ database }) => database).map((one) => checkDatabase(one, values))),
    Promise.all(description.services.map((service) => checkService(service, description, deps))),
  ])
  return parts.flat().filter((one) => one !== null)
}

const inFolder = (folder: string) => (folder === '' ? 'the folder of the project' : folder)

// Tools.

/** What each tool is asked, in the order of trying. Most take `--version`. */
const QUESTIONS: Partial<Record<ToolName, string[]>> = {
  go: ['go version'],
  java: ['java -version'],
  python: ['python3 --version', 'python --version'],
}

async function versionOf(name: ToolName, { folder, env = process.env }: CheckDeps): Promise<string | null> {
  for (const command of QUESTIONS[name] ?? [`${name} --version`]) {
    const output = new Output(2_000)
    const clean = cleanEnv(env)
    try {
      const running = start(launchOf(command, [], { folder: folder.root, env: clean }), {
        cwd: folder.root,
        env: clean,
        onText: (text) => output.add(text),
      })
      const never = new AbortController().signal
      const { exitCode } = await untilEnd(running, { timeoutMs: VERSION_MS, signal: never })
      const version = exitCode === 0 ? versionIn(output.text) : null
      if (version) return version
    } catch {
      // It is not installed under this name.
    }
  }
  return null
}

async function checkTool({ name, version }: EnvironmentDescription['tools'][number], deps: CheckDeps): Promise<Item> {
  const found = await versionOf(name, deps)
  const wanted = version === '*' ? '' : `, wanted: ${version}`
  if (found === null) {
    const which = version === '*' ? '' : ` in a version that fits ${version}`
    return item('tool', name, 'missing', `Not found${wanted}`, `Install ${name}${which}, and restart VS Code.`)
  }
  if (isInRange(found, version)) return item('tool', name, 'ok', `${found}${wanted}`)
  return item('tool', name, 'problem', `${found}${wanted}`, `Install a version of ${name} that fits ${version}.`)
}

// Packages.

const INSTALL: Record<PackageManager, string> = {
  npm: 'npm ci',
  pnpm: 'pnpm install --frozen-lockfile',
  yarn: 'yarn install --frozen-lockfile',
  uv: 'uv sync --locked',
}

interface NpmLock {
  packages?: Record<string, { version?: string; link?: boolean; optional?: boolean; devOptional?: boolean } | undefined>
}

/** How many packages npm installed otherwise than the lock file says. Null when that cannot be told. */
function npmDifferences(lock: string, installed: string): number | null {
  try {
    const wanted = (JSON.parse(lock) as NpmLock).packages
    const found = (JSON.parse(installed) as NpmLock).packages
    if (!wanted || !found) return null
    return Object.entries(wanted).filter(([path, one]) => {
      // Optional ones are left out on the systems they are not for.
      if (!path.includes('node_modules/') || !one || one.link || one.optional || one.devOptional) return false
      return found[path]?.version !== one.version
    }).length
  } catch {
    return null
  }
}

async function checkPackages(
  { manager, folder: at }: EnvironmentDescription['packages'][number],
  folder: WorkFolder,
): Promise<Item> {
  const inside = (path: string) => (at === '' ? path : `${at}/${path}`)
  /** Also null for one that is behind a link, or not a file. */
  const read = (path: string) => folder.read(inside(path)).catch(() => null)
  const has = async (path: string) => (await folder.size(inside(path)).catch(() => null)) !== null
  const name = inside(LOCK_FILES[manager])
  const fix = `Run "${INSTALL[manager]}" in ${inFolder(at)}.`
  const missing = item('package', name, 'missing', 'Not installed', fix)
  const differs = (detail: string) => item('package', name, 'problem', detail, fix)
  const lock = await read(LOCK_FILES[manager])
  if (lock === null) {
    return item(
      'package',
      name,
      'problem',
      'The lock file is not there',
      'Correct the folder in .adlc/environment.yaml.',
    )
  }
  if (manager === 'npm') {
    const installed = await read('node_modules/.package-lock.json')
    if (installed === null) return missing
    const differences = npmDifferences(lock, installed)
    if (differences) return differs(`${differences} ${differences === 1 ? 'package differs' : 'packages differ'}`)
  } else if (manager === 'pnpm') {
    const installed = await read('node_modules/.pnpm/lock.yaml')
    if (installed === null) return missing
    if (installed !== lock) return differs('Another version of the lock file was installed')
  } else if (manager === 'yarn') {
    const signs = ['node_modules/.yarn-integrity', 'node_modules/.yarn-state.yml', '.pnp.cjs']
    if (!(await Promise.all(signs.map(has))).includes(true)) return missing
  } else if (!(await has('.venv/pyvenv.cfg'))) return missing
  return item('package', name, 'ok', 'Installed')
}

// Variables.

async function checkVariables(
  { variables, envFiles }: EnvironmentDescription,
  values: LocalVariables,
  folder: WorkFolder,
): Promise<Item[]> {
  const file = envFiles[0]
  const example = file && `${file}.example`
  const explains = example && (await folder.size(example).catch(() => null)) !== null ? example : null
  return variables.map(({ name, required, help }) => {
    if (values.isSet(name)) return item('variable', name, 'ok', 'Set')
    if (!required) return item('variable', name, 'note', 'Not set, and not required')
    const where = file ? `Add it to ${file}.` : 'Set it on this computer, and restart VS Code.'
    const about = help ?? (explains ? `${explains} explains it.` : null)
    return item('variable', name, 'missing', 'Not set', [where, about].filter(Boolean).join(' '))
  })
}

async function checkDatabase(
  { name }: EnvironmentDescription['variables'][number],
  values: LocalVariables,
): Promise<Item | null> {
  // The missing variable is said already.
  if (!values.isSet(name)) return null
  const answer = await values.databaseAnswer(name)
  const title = `Database of ${name}`
  if (answer.how === 'answers') return item('service', title, 'ok', `Answers in ${answer.ms} ms`)
  if (answer.how === 'unknown') return item('service', title, 'note', 'This kind of address cannot be tried')
  const fix = `Start the database, or correct the address in ${name}. A VPN or a firewall can also be in the way.`
  return item('service', title, 'problem', 'Does not answer', fix)
}

// Services and their ports.

/** `since 3 hours`. */
function sinceText(since: Date | null, now = Date.now()): string {
  if (!since) return ''
  const minutes = Math.max(0, Math.round((now - since.getTime()) / 60_000))
  const [count, unit] =
    minutes < 60
      ? [minutes, 'minute']
      : minutes < 48 * 60
        ? [Math.round(minutes / 60), 'hour']
        : [Math.round(minutes / 1440), 'day']
  return count < 1 ? ', since a moment ago' : `, since ${count} ${unit}${count === 1 ? '' : 's'}`
}

/** The name of a program cannot be trusted to be short, or one line. */
export const holderText = (holder: PortHolder | null) =>
  // eslint-disable-next-line no-control-regex
  holder ? `"${holder.name.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, 60)}"` : 'another program'

/** Whether a program works in the folder, or below it. */
export function worksIn(holder: PortHolder | null, root: string): boolean {
  if (!holder?.folder) return false
  const path = relative(root, holder.folder)
  return path === '' || (!/^\.\.([\\/]|$)/.test(path) && !isAbsolute(path))
}

/** Where a service says that it works. Null when it only has its port. */
export function healthUrlOf(
  { health, port, name }: Pick<EnvironmentDescription['services'][number], 'health' | 'port' | 'name'>,
  ports: Readonly<Record<string, number>>,
): string | null {
  if (health === null) return null
  return health.startsWith('/') ? `http://127.0.0.1:${ports[name] ?? port}${health}` : withPorts(health, ports)
}

async function checkService(
  service: EnvironmentDescription['services'][number],
  description: EnvironmentDescription,
  { folder, services = [], computer = new Computer() }: CheckDeps,
): Promise<Item> {
  const { name } = service
  const known = services.find((one) => one.name === name && one.status !== 'stopped')
  const ports = Object.fromEntries(
    description.services.flatMap((one) => {
      const port = services.find((other) => other.name === one.name)?.port ?? one.port
      return port === null ? [] : [[one.name, port]]
    }),
  )
  const port = ports[name] ?? null
  const url = healthUrlOf(service, ports)
  const answers = url ? await isHealthy(url) : port !== null && (await isAnswering(port))
  const at = port === null ? '' : ` at port ${port}`
  if (known) {
    if (known.status === 'starting') return item('service', name, 'note', `Is starting${at}`)
    if (known.status === 'running' && (answers || (url === null && port === null))) {
      return item('service', name, 'ok', `Runs${at}`)
    }
    const detail = known.status === 'failed' ? 'It ended by itself' : `Does not answer${at}`
    return item('service', name, 'problem', detail, 'Look at its log, and start the services again.')
  }
  if (port === null) {
    if (answers) return item('service', name, 'ok', 'Answers')
    return item('service', name, 'note', 'Not started')
  }
  const state = await stateOfPort(port)
  // A container gets its port from the program that runs containers, which has the right.
  if (state === 'free' || (state === 'forbidden' && service.compose)) {
    return item('service', name, 'note', `Not started. Port ${port} is free`)
  }
  if (state === 'forbidden') {
    const text = forbiddenText(port)
    if (canMove(service)) return item('port', name, 'note', `${text}. ADLC starts ${name} on another port`)
    return item(
      'port',
      name,
      'problem',
      text,
      `Give ${name} a port from 1024 on that nobody uses, such as ${port + 8_000}.`,
    )
  }
  const holder = await computer.holderOf(port)
  const isOurs = worksIn(holder, folder.root)
  // A health address says that it is the right one. A port alone does not, unless its program works in this folder.
  if (isOurs && (answers || url === null)) return item('service', name, 'ok', `Runs already${at}`)
  if (url !== null && answers && holder?.folder === null) return item('service', name, 'ok', `Answers${at}`)
  const who = holderText(holder)
  if (isOurs) {
    const fix = `Look at the output of ${who}${holder ? ` (process ${holder.pid})` : ''}, or stop it.`
    return item('service', name, 'problem', `Runs${at} and does not answer at its health address`, fix)
  }
  const used = `Port ${port} is in use by ${who}${sinceText(holder?.since ?? null)}`
  if (canMove(service)) {
    return item('port', name, 'note', `${used}. ADLC starts ${name} on another port`)
  }
  const stop = holder ? `Stop ${who} (process ${holder.pid}).` : `Stop the program that uses port ${port}.`
  return item(
    'port',
    name,
    'problem',
    used,
    `${stop} ${name} cannot use another port, because it is not told its port.`,
  )
}
