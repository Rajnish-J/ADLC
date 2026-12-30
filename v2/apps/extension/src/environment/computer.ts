// What this computer says about its processes and ports. Each system is asked in its own way. An answer that does not come
// is null, and never a guess: whoever wants to stop a process has to know that it is the right one.
import { execFile } from 'node:child_process'
import { readdir, readFile, readlink } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { basename, join } from 'node:path'

const TIMEOUT_MS = 10_000

/** What a program of the system prints. Null when it is not there, fails or takes too long. */
export type AskSystem = (program: string, args: readonly string[]) => Promise<string | null>

export const askSystem: AskSystem = (program, args) =>
  new Promise((done) => {
    // In plain English, whatever the language of the computer.
    const env = { ...process.env, LC_ALL: 'C' }
    execFile(program, [...args], { timeout: TIMEOUT_MS, windowsHide: true, env }, (error, stdout) =>
      done(error ? null : stdout),
    )
  })

const powershell = (ask: AskSystem, script: string) => {
  const root = process.env.SystemRoot ?? 'C:\\Windows'
  const program = join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  return ask(program, ['-NoProfile', '-NonInteractive', '-Command', script])
}

export interface PortHolder {
  pid: number
  name: string
  since: Date | null
  /** The folder it works in. Null when the system does not say. */
  folder: string | null
}

export interface ComputerDeps {
  platform?: NodeJS.Platform
  ask?: AskSystem
}

/** The system answers these for a process that is there, and that belongs to this person. */
export class Computer {
  private readonly platform: NodeJS.Platform
  private readonly ask: AskSystem

  constructor({ platform = process.platform, ask = askSystem }: ComputerDeps = {}) {
    this.platform = platform
    this.ask = ask
  }

  /**
   * When a process began, as a text that is the same as long as it runs. The system gives the number of a process to
   * another one later, so the number alone does not say which process it is.
   */
  async startOf(pid: number): Promise<string | null> {
    if (this.platform === 'linux') {
      const [fields, boot] = await Promise.all([
        linuxFields(pid),
        readFile('/proc/sys/kernel/random/boot_id', 'utf8').catch(() => ''),
      ])
      // It counts from the start of the computer, so it needs to say which start.
      return fields ? `${boot.trim()}:${fields[19]}` : null
    }
    if (this.platform === 'win32') {
      const text = await powershell(this.ask, `(Get-Process -Id ${pid}).StartTime.ToFileTimeUtc()`)
      return text?.trim() || null
    }
    return (await this.ask('ps', ['-o', 'lstart=', '-p', String(pid)]))?.trim() || null
  }

  /** Whether one process was started by another one, or by one that it started. */
  async isBelow(pid: number, above: number): Promise<boolean> {
    let at = pid
    for (let depth = 0; depth < 30 && at > 1; depth++) {
      if (at === above) return true
      const parent = await this.parentOf(at)
      if (parent === null || parent === at) return false
      at = parent
    }
    return false
  }

  /** Who listens on a port. Null when nobody does, or when it belongs to another user. */
  async holderOf(port: number): Promise<PortHolder | null> {
    if (this.platform === 'linux') return linuxHolder(port)
    if (this.platform === 'win32') {
      const script =
        `$c = Get-NetTCPConnection -State Listen -LocalPort ${port} | Select-Object -First 1; ` +
        '$p = Get-Process -Id $c.OwningProcess; ' +
        "'{0}|{1}|{2:o}' -f $p.Id, $p.ProcessName, $p.StartTime.ToUniversalTime()"
      const [pid = '', name = '', since = ''] = ((await powershell(this.ask, script)) ?? '').trim().split('|')
      return Number(pid) > 0 ? { pid: Number(pid), name, since: dateOf(since), folder: null } : null
    }
    const text = await this.ask('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-Fpc'])
    const pid = Number(/^p(\d+)$/m.exec(text ?? '')?.[1])
    if (!pid) return null
    const [began, files] = await Promise.all([
      this.startOf(pid),
      this.ask('lsof', ['-a', '-p', String(pid), '-d', 'cwd', '-Fn']),
    ])
    return {
      pid,
      name: /^c(.+)$/m.exec(text!)?.[1] ?? 'a program',
      since: dateOf(began ?? ''),
      folder: /^n(\/.*)$/m.exec(files ?? '')?.[1] ?? null,
    }
  }

  private async parentOf(pid: number): Promise<number | null> {
    if (this.platform === 'linux') return Number((await linuxFields(pid))?.[1]) || null
    const text =
      this.platform === 'win32'
        ? await powershell(this.ask, `(Get-CimInstance Win32_Process -Filter 'ProcessId=${pid}').ParentProcessId`)
        : await this.ask('ps', ['-o', 'ppid=', '-p', String(pid)])
    return Number(text?.trim()) || null
  }
}

const dateOf = (text: string): Date | null => {
  const date = new Date(text)
  return text === '' || Number.isNaN(date.getTime()) ? null : date
}

/** The fields of a process after its name, which can hold spaces and brackets. Null for one that ended. */
async function linuxFields(pid: number): Promise<string[] | null> {
  try {
    const text = await readFile(`/proc/${pid}/stat`, 'utf8')
    const fields = text.slice(text.lastIndexOf(')') + 2).split(' ')
    // A zombie ended, and only waits for its parent to notice.
    return fields[0] === 'Z' ? null : fields
  } catch {
    return null
  }
}

/** From the file of the program. A program can call its main thread something else, as Node 24 does ("MainThread"). */
async function linuxName(pid: number): Promise<string> {
  const file = await readlink(`/proc/${pid}/exe`).catch(() => null)
  // The system adds this after an update of the program.
  if (file) return basename(file.replace(/ \(deleted\)$/, ''))
  return (await readFile(`/proc/${pid}/comm`, 'utf8').catch(() => '')).trim() || 'a program'
}

/** Reads what `ss -p` would say, which not every Linux has. */
async function linuxHolder(port: number): Promise<PortHolder | null> {
  const ending = `:${port.toString(16).toUpperCase().padStart(4, '0')}`
  const sockets = new Set<string>()
  for (const file of ['/proc/net/tcp', '/proc/net/tcp6']) {
    for (const line of (await readFile(file, 'utf8').catch(() => '')).split('\n').slice(1)) {
      const fields = line.trim().split(/\s+/)
      if (fields[1]?.endsWith(ending) && fields[3] === '0A') sockets.add(`socket:[${fields[9]}]`)
    }
  }
  if (sockets.size === 0) return null
  for (const id of await readdir('/proc').catch(() => [])) {
    if (!/^\d+$/.test(id)) continue
    for (const file of await readdir(`/proc/${id}/fd`).catch(() => [])) {
      if (!sockets.has(await readlink(`/proc/${id}/fd/${file}`).catch(() => ''))) continue
      const pid = Number(id)
      const [name, folder, fields, uptime] = await Promise.all([
        linuxName(pid),
        readlink(`/proc/${id}/cwd`).catch(() => null),
        linuxFields(pid),
        readFile('/proc/uptime', 'utf8').catch(() => ''),
      ])
      // Counted in hundredths of a second since the computer started.
      const seconds = Number.parseFloat(uptime) - Number(fields?.[19]) / 100
      const since = Number.isFinite(seconds) ? new Date(Date.now() - seconds * 1000) : null
      return { pid, name, since, folder }
    }
  }
  return null
}

// Ports.

/** `forbidden`: nobody uses it, but the system does not let this person open it. */
export type PortState = 'free' | 'used' | 'forbidden'

const tryPort = (port: number, host: string) =>
  new Promise<PortState>((done) => {
    const server = createServer()
    server.once('error', ({ code }: NodeJS.ErrnoException) => {
      if (code === 'EACCES') return done('forbidden')
      // A computer without IPv6 has no such address, so nobody uses it.
      done(code === 'EADDRNOTAVAIL' || code === 'EAFNOSUPPORT' ? 'free' : 'used')
    })
    server.listen({ port, host, exclusive: true }, () => server.close(() => done('free')))
  })

/** How many milliseconds an address needs to take a connection. Null when it does not. */
export const answersIn = (host: string, port: number, timeoutMs: number) =>
  new Promise<number | null>((done) => {
    const began = performance.now()
    const socket = connect({ host, port, timeout: timeoutMs })
    const finish = (answer: number | null) => {
      socket.destroy()
      done(answer)
    }
    socket.once('connect', () => finish(Math.round(performance.now() - began)))
    socket.once('timeout', () => finish(null))
    socket.once('error', () => finish(null))
  })

/** Whether a port of this computer takes connections, over either kind of address. */
export async function isAnswering(port: number): Promise<boolean> {
  const answers = await Promise.all(['127.0.0.1', '::1'].map((host) => answersIn(host, port, 1_000)))
  return answers.some((answer) => answer !== null)
}

/** Whether a service could listen there now, and if not, why. */
export async function stateOfPort(port: number): Promise<PortState> {
  // Some systems let two programs have one port, on different addresses.
  if (await isAnswering(port)) return 'used'
  const state = await tryPort(port, '127.0.0.1')
  return state === 'free' ? tryPort(port, '::') : state
}

export const isPortFree = async (port: number): Promise<boolean> => (await stateOfPort(port)) === 'free'

/** Linux and macOS keep the ports below for administrators. */
const FIRST_OPEN_PORT = 1024

export const forbiddenText = (port: number) =>
  port < FIRST_OPEN_PORT
    ? `Port ${port} needs administrator rights`
    : `This computer does not let you open port ${port}`

const TRIES = 200

/** The first free port after one, so that people recognise it. Leaves out those that are given away already. */
export async function freePortAfter(port: number, taken: ReadonlySet<number> = new Set()): Promise<number | null> {
  // Ten further for 4000, so that it does not take the place of its neighbour 4001. And 8080 for 80.
  for (let next = port + (port < FIRST_OPEN_PORT ? 8_000 : 10), tries = 0; tries < TRIES; tries++, next++) {
    if (next > 65_535) next = 10_000
    if (!taken.has(next) && (await isPortFree(next))) return next
  }
  return null
}
