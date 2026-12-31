// The services of one environment: started one after the other in the order in which they wait for each other, watched,
// and stopped together. Only what was started here is stopped here.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import type { EnvironmentStatus } from '@adlc/contracts'
import {
  canMove,
  startOrder,
  withPorts,
  type DescribedService,
  type EnvironmentDescription,
} from '@adlc/core/environment'
import { cleanEnv, CommandProblem, launchOf } from '../debug/command.js'
import { TimedLines } from '../debug/logs.js'
import { Output, start, untilEnd, type Running } from '../debug/process.js'
import { isHealthy } from '../debug/server.js'
import { healthUrlOf, holderText, worksIn, type KnownService } from './check.js'
import { forbiddenText, freePortAfter, isAnswering, stateOfPort } from './computer.js'
import type { KnownProcess, Register, StartedService, StopContainer } from './register.js'

const LOG_KEPT = 100_000

export interface ServiceTimes {
  /** For one service to answer. The first start of a web app can compile for a long time. */
  readyMs: number
  /** A service without a port or an address counts as running when it is still there after this time. */
  settleMs: number
  containerMs: number
}
const TIMES: ServiceTimes = { readyMs: 120_000, settleMs: 1_500, containerMs: 300_000 }
const POLL_MS = 250

/** The program that runs the containers. Only used after the yes of the person. */
export const CONTAINER_PROGRAM = 'docker'

export interface GroupDeps {
  register: Pick<Register, 'computer'>
  /** The folder of the repository. */
  root: string
  env?: NodeJS.ProcessEnv
  times?: Partial<ServiceTimes>
  containerProgram?: string
  /** Something about the services changed: written down before anybody hears of it. */
  onChange: () => Promise<void>
}

class Service {
  status: EnvironmentStatus = 'stopped'
  running: Running | null = null
  /** It ran already in this folder, so it is used and never stopped. */
  isGuest = false
  processes: KnownProcess[] = []
  readonly output = new Output(LOG_KEPT)
  readonly lines = new TimedLines((text) => this.output.add(text))

  constructor(
    readonly described: DescribedService,
    readonly port: number | null,
  ) {}
}

export class ServiceGroup {
  /** Given to every service, so that a person can see where a process comes from. */
  readonly id = randomUUID()
  private services: Service[] = []
  private readonly stopping = new AbortController()

  constructor(
    private readonly description: EnvironmentDescription,
    private readonly deps: GroupDeps,
  ) {}

  get known(): KnownService[] {
    return this.services.map(({ described: { name }, port, status }) => ({ name, port, status }))
  }

  /** What has to be found again after a crash. */
  get started(): StartedService[] {
    return this.services
      .filter(
        ({ isGuest, status, processes, described }) =>
          !isGuest &&
          (processes.length > 0 || (described.compose !== null && status !== 'stopped' && status !== 'failed')),
      )
      .map(({ described: { name, compose }, port, processes }) => ({
        name,
        port,
        processes,
        compose: compose && { file: join(this.deps.root, ...compose.file.split('/')), service: compose.service },
      }))
  }

  get status(): EnvironmentStatus {
    const all = this.services.map(({ status }) => status)
    for (const status of ['failed', 'starting', 'running'] as const) if (all.includes(status)) return status
    return 'stopped'
  }

  /** The last lines of a service, with secrets in them. Null for one that was not started here. */
  logOf(name: string): string | null {
    const service = this.services.find(({ described }) => described.name === name)
    return service && !service.isGuest ? service.output.text : null
  }

  /**
   * Starts the services and waits until each one answers. When one does not, all of them are stopped again.
   * @throws CommandProblem that says why.
   */
  async start(signal?: AbortSignal): Promise<void> {
    const order = startOrder(this.description.services)
    if (!order || order.length === 0) throw new CommandProblem('No service is described in .adlc/environment.yaml.')
    const stop = signal ? AbortSignal.any([signal, this.stopping.signal]) : this.stopping.signal
    this.services = await this.withFreePorts(order)
    try {
      for (const service of this.services) {
        if (stop.aborted) throw new CommandProblem('The services were stopped before all of them had started.')
        if (!service.isGuest) await this.startOne(service, stop)
      }
    } catch (error) {
      const failed = this.services.find(({ status }) => status === 'failed')
      await this.stopAll()
      // So that the reason stays in sight. Nothing of it runs any more.
      if (failed) failed.status = 'failed'
      await this.deps.onChange()
      throw error
    }
  }

  async stop(): Promise<void> {
    await this.stopAll()
    await this.deps.onChange()
  }

  /** In the opposite order, so that nothing loses what it needs while it still works. */
  private async stopAll(): Promise<void> {
    // From here on the end of a service is no surprise.
    this.stopping.abort()
    for (const service of [...this.services].reverse()) {
      if (service.isGuest) continue
      if (service.described.compose && service.status !== 'stopped') {
        const { file, service: name } = service.described.compose
        await this.stopContainer({ file: join(this.deps.root, ...file.split('/')), service: name })
      }
      await service.running?.stop()
      service.lines.end()
      service.processes = []
      service.status = 'stopped'
    }
  }

  readonly stopContainer: StopContainer = async ({ file, service }) =>
    (await this.container(file, ['stop', service], () => {})) === 0

  private get ports(): Record<string, number> {
    return Object.fromEntries(
      this.services.flatMap(({ described, port }) => (port === null ? [] : [[described.name, port]])),
    )
  }

  /** The described port, or a free one for a service that can be told. */
  private async withFreePorts(order: readonly DescribedService[]): Promise<Service[]> {
    const { computer } = this.deps.register
    const taken = new Set(order.flatMap(({ port }) => port ?? []))
    const services: Service[] = []
    for (const described of order) {
      const { name, port } = described
      const state = port === null ? 'free' : await stateOfPort(port)
      // A container gets its port from the program that runs containers, which has the right.
      if (port === null || state === 'free' || (state === 'forbidden' && described.compose)) {
        services.push(new Service(described, port))
        continue
      }
      const holder = await computer.holderOf(port)
      const url = healthUrlOf(described, { [name]: port })
      // Only one that works in this very folder: that of another folder has other code.
      if (worksIn(holder, this.deps.root) && (url === null || (await isHealthy(url)))) {
        const guest = new Service(described, port)
        guest.isGuest = true
        guest.status = 'running'
        services.push(guest)
        continue
      }
      const free = canMove(described) ? await freePortAfter(port, taken) : null
      if (free === null) {
        const why = canMove(described)
          ? 'and no other one is free'
          : `and ${name} is not told its port, so it cannot use another one`
        if (state === 'forbidden') throw new CommandProblem(`${forbiddenText(port)}, ${why}.`)
        throw new CommandProblem(
          `Port ${port} is in use by ${holderText(holder)}${holder ? ` (process ${holder.pid})` : ''}, ${why}.`,
        )
      }
      taken.add(free)
      services.push(new Service(described, free))
    }
    return services
  }

  private envOf({ env }: DescribedService): NodeJS.ProcessEnv {
    const own = Object.entries({ ...this.description.env, ...env }).map(([name, text]) => [
      name,
      withPorts(text, this.ports),
    ])
    return cleanEnv(this.deps.env ?? process.env, { ...Object.fromEntries(own), ADLC_ENVIRONMENT: this.id })
  }

  private async startOne(service: Service, signal: AbortSignal): Promise<void> {
    const { described } = service
    const times = { ...TIMES, ...this.deps.times }
    service.status = 'starting'
    await this.deps.onChange()
    if (described.compose) return this.startContainer(service)
    const cwd = join(this.deps.root, ...described.folder.split('/').filter(Boolean))
    const env = this.envOf(described)
    const launch = launchOf(withPorts(described.command!, this.ports), [], { folder: cwd, env })
    const running = start(launch, { cwd, env, onText: (text) => service.lines.add(text) })
    service.running = running
    let ending: string | null = null
    running.ended.then(
      (code) => (ending = `ended with code ${code ?? 'unknown'}`),
      () => (ending = 'could not be started. Is its program installed, and is its folder there?'),
    )
    // Before anything else, so that a crash from now on leaves nothing that nobody knows.
    await this.remember(service, running.pid)
    const url = healthUrlOf(described, this.ports)
    const isReady = await this.isReady(service, url, () => ending !== null, times, signal)
    if (signal.aborted) throw new CommandProblem('The services were stopped before all of them had started.')
    if (!isReady) {
      service.status = 'failed'
      service.lines.end()
      const seconds = Math.round(times.readyMs / 1000)
      const place = url ?? `port ${service.port}`
      throw new CommandProblem(`${described.name} ${ending ?? `did not answer at ${place} within ${seconds} seconds`}.`)
    }
    if (service.port !== null) await this.rememberHolder(service, running.pid!)
    service.status = 'running'
    await this.deps.onChange()
    // From now on an end is a surprise, unless ADLC stops it.
    void running.ended
      .catch(() => null)
      .then(async () => {
        if (service.status !== 'running' || this.stopping.signal.aborted) return
        service.status = 'failed'
        service.processes = []
        service.lines.end()
        await this.deps.onChange()
      })
  }

  private async isReady(
    { port }: Service,
    url: string | null,
    hasEnded: () => boolean,
    { readyMs, settleMs }: ServiceTimes,
    signal: AbortSignal,
  ): Promise<boolean> {
    if (url === null && port === null) {
      await wait(settleMs, undefined, { signal }).catch(() => {})
      return !hasEnded()
    }
    for (
      const until = Date.now() + readyMs;
      Date.now() < until && !signal.aborted && !hasEnded();
      await wait(POLL_MS)
    ) {
      const answers = url === null ? await isAnswering(port!) : await isHealthy(url, signal)
      if (answers) return !hasEnded()
    }
    return false
  }

  private async remember(service: Service, pid: number | undefined): Promise<void> {
    if (pid === undefined) return
    const start = await this.deps.register.computer.startOf(pid)
    if (start === null || service.processes.some((one) => one.pid === pid)) return
    service.processes = [...service.processes, { pid, start }]
    await this.deps.onChange()
  }

  /** The program behind the port outlives the one that started it when that one is killed alone. */
  private async rememberHolder(service: Service, startedPid: number): Promise<void> {
    const { computer } = this.deps.register
    const holder = await computer.holderOf(service.port!)
    if (holder && (await computer.isBelow(holder.pid, startedPid))) await this.remember(service, holder.pid)
  }

  private async startContainer(service: Service): Promise<void> {
    const { file, service: name } = service.described.compose!
    const path = join(this.deps.root, ...file.split('/'))
    let list = ''
    const listed = await this.container(path, ['ps', '--status', 'running', '--services'], (text) => (list += text))
    if (listed === 0 && list.split(/\r?\n/).includes(name)) {
      // Somebody else started it, so it is theirs.
      service.isGuest = true
      service.status = 'running'
      return this.deps.onChange()
    }
    const env = this.envOf(service.described)
    const code = await this.container(path, ['up', '--detach', '--wait', name], (text) => service.lines.add(text), env)
    if (code !== 0) {
      service.status = 'failed'
      service.lines.end()
      const why = code === null ? 'could not be started' : `ended with code ${code}`
      // What it began may still run.
      await this.stopContainer({ file: path, service: name })
      throw new CommandProblem(`The container ${name} ${why}. Its log says more.`)
    }
    service.status = 'running'
    await this.deps.onChange()
  }

  /** The exit code. Null when the program is not there or takes too long. */
  private async container(
    file: string,
    args: readonly string[],
    onText: (text: string) => void,
    env = cleanEnv(this.deps.env ?? process.env),
  ): Promise<number | null> {
    const { containerProgram = CONTAINER_PROGRAM, root, times } = this.deps
    const launch = { program: containerProgram, args: ['compose', '-f', file, ...args] }
    try {
      const running = start(launch, { cwd: root, env, onText })
      const timeoutMs = times?.containerMs ?? TIMES.containerMs
      return (await untilEnd(running, { timeoutMs, signal: new AbortController().signal })).exitCode
    } catch {
      return null
    }
  }
}
