// What ADLC started on this computer, written down where every window finds it. After a crash of VS Code it says which
// processes are left. A process is stopped only when its number and its start are those that were written down, because
// the system gives the number of a process to another one later.
import { mkdir, readdir } from 'node:fs/promises'
import { setTimeout as wait } from 'node:timers/promises'
import { z } from 'zod'
import { WorkFolder } from '../runs/folder.js'
import { taskkill } from '../debug/process.js'
import { Computer } from './computer.js'

const KnownProcessSchema = z.object({ pid: z.int().positive(), start: z.string().min(1) })
export type KnownProcess = z.infer<typeof KnownProcessSchema>

const StartedServiceSchema = z.object({
  name: z.string(),
  port: z.int().nullable(),
  /** The one that ADLC started, and the one that has the port, which can be far below it. */
  processes: z.array(KnownProcessSchema),
  /** A container, by the full path of its compose file. */
  compose: z.object({ file: z.string(), service: z.string() }).nullable(),
})
export type StartedService = z.infer<typeof StartedServiceSchema>

const RecordSchema = z.object({
  id: z.uuid(),
  /** The VS Code window that keeps the record. */
  window: KnownProcessSchema,
  /** The full path of the project. It stays on this computer. */
  root: z.string(),
  /** The folder that all working folders of the repository belong to. */
  repository: z.string().nullable(),
  projectKey: z.string().nullable(),
  runId: z.string().nullable(),
  isOwn: z.boolean(),
  /** Stand for the databases of the project. See LocalVariables. */
  databaseKeys: z.array(z.string()),
  startedAt: z.iso.datetime(),
  services: z.array(StartedServiceSchema),
})
export type EnvironmentRecord = z.infer<typeof RecordSchema>

const GRACE_MS = 3_000
const POLL_MS = 100

export type StopContainer = (compose: NonNullable<StartedService['compose']>) => Promise<boolean>

export class Register {
  private readonly folder: WorkFolder
  /** One change of a file after the other, so that a late write does not bring back what was removed. */
  private last: Promise<unknown> = Promise.resolve()

  /** @param path A folder of the extension, for all windows of this person. */
  constructor(
    private readonly path: string,
    readonly computer = new Computer(),
    private readonly platform: NodeJS.Platform = process.platform,
  ) {
    this.folder = new WorkFolder(path)
  }

  write(record: EnvironmentRecord): Promise<void> {
    return this.inTurn(async () => {
      await mkdir(this.path, { recursive: true })
      await this.folder.write(`${record.id}.json`, JSON.stringify(record))
    })
  }

  remove(id: string): Promise<void> {
    return this.inTurn(() => this.folder.remove(`${id}.json`))
  }

  private inTurn(work: () => Promise<void>): Promise<void> {
    const turn = this.last.then(work)
    this.last = turn.catch(() => {})
    return turn
  }

  /** Without files that cannot be read: another version may have written them. */
  async all(): Promise<EnvironmentRecord[]> {
    const names = await readdir(this.path).catch(() => [])
    const records = await Promise.all(
      names
        .filter((name) => /^[\da-f-]{36}\.json$/.test(name))
        .map(async (name) => {
          try {
            return RecordSchema.safeParse(JSON.parse((await this.folder.read(name)) ?? 'null')).data ?? null
          } catch {
            return null
          }
        }),
    )
    return records.filter((record) => record !== null)
  }

  async isSame({ pid, start }: KnownProcess): Promise<boolean> {
    return (await this.computer.startOf(pid)) === start
  }

  /** The records of windows that are still open. */
  async live(): Promise<EnvironmentRecord[]> {
    const all = await this.all()
    const areOpen = await Promise.all(all.map(({ window }) => this.isSame(window)))
    return all.filter((_, at) => areOpen[at])
  }

  /** What windows left behind that are gone. Records of which nothing runs any more are deleted. */
  async leftovers(): Promise<EnvironmentRecord[]> {
    const left: EnvironmentRecord[] = []
    for (const record of await this.all()) {
      if (await this.isSame(record.window)) continue
      const services: StartedService[] = []
      for (const service of record.services) {
        const areSame = await Promise.all(service.processes.map((one) => this.isSame(one)))
        const processes = service.processes.filter((_, at) => areSame[at])
        // Whether a container still runs is not asked here: that would start its program without a yes.
        if (processes.length > 0 || service.compose) services.push({ ...service, processes })
      }
      if (services.length > 0) left.push({ ...record, services })
      else await this.remove(record.id)
    }
    return left
  }

  /** Stops what a window left behind. False when something still runs after it. */
  async stop(record: EnvironmentRecord, stopContainer: StopContainer): Promise<boolean> {
    const results = await Promise.all(
      record.services.map(async ({ processes, compose }) => {
        const areGone = await Promise.all(processes.map((one) => this.end(one)))
        return !areGone.includes(false) && (compose === null || (await stopContainer(compose)))
      }),
    )
    const isDone = !results.includes(false)
    if (isDone) await this.remove(record.id)
    return isDone
  }

  /** Ends a process and what it started. Only when it is the one that was written down. */
  private async end(known: KnownProcess): Promise<boolean> {
    if (!(await this.isSame(known))) return true
    if (this.platform === 'win32') {
      await taskkill(known.pid, process.env)
      return this.isGone(known, GRACE_MS)
    }
    signal(known.pid, 'SIGTERM')
    if (await this.isGone(known, GRACE_MS)) return true
    // It is still the same one, so this is no other process.
    signal(known.pid, 'SIGKILL')
    return this.isGone(known, GRACE_MS)
  }

  private async isGone(known: KnownProcess, timeoutMs: number): Promise<boolean> {
    for (const until = Date.now() + timeoutMs; ; await wait(POLL_MS)) {
      if (!(await this.isSame(known))) return true
      if (Date.now() >= until) return false
    }
  }
}

/** ADLC starts each service in a group of its own. The one that has the port may be only a member of it. */
function signal(pid: number, name: NodeJS.Signals): void {
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, name)
      return
    } catch {
      // There is no such group, or it ended by itself.
    }
  }
}
