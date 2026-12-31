// Tells the platform what a check found and which services run, so that a person sees it in the web app, and so that a run
// that waits for a check can go on. What cannot be sent is not kept: the next check says it again.
import type { ReportEnvironmentInput, ThisComputer } from '@adlc/contracts'
import type { ConnectionState } from '../platform/connection.js'
import type { PlatformClient } from '../platform/client.js'
import type { CallPlatform } from '../runs/material.js'
import type { EnvironmentDesk, LastCheck } from './desk.js'

export type ReporterClient = Pick<PlatformClient, 'reportCheck' | 'reportEnvironment' | 'reportStillRunning'>

export interface ReporterDeps {
  call: CallPlatform<ReporterClient>
  desk: Pick<EnvironmentDesk, 'state' | 'lastCheck' | 'onChange' | 'stillRunning'>
  computer: () => ThisComputer
  /** The id of this window. */
  clientId: () => string
  activeRun: () => { runId: string; projectKey: string } | null
  /** The project of the open folder when no run says it. Null when that is not known: then nothing is told. */
  project: () => Promise<string | null>
}

export class EnvironmentReporter {
  /** Each check is told once, whoever asks for it. */
  private readonly told = new WeakMap<LastCheck, Promise<void>>()
  /** What the platform knows about the run of this window. The same again says nothing new. */
  private known = ''
  private sentState = ''
  /** The project of an environment stays the same, also when its run is over. */
  private place: { id: string; projectKey: string } | null = null
  private last: Promise<void> = Promise.resolve()
  private isConnected = false

  constructor(private readonly deps: ReporterDeps) {
    deps.desk.onChange(() => this.look())
  }

  /** Call it whenever the connection changes. */
  update({ status }: ConnectionState): void {
    const wasConnected = this.isConnected
    this.isConnected = status === 'connected'
    if (!this.isConnected || wasConnected) return
    void this.inTurn(async () => {
      const { call, computer, desk } = this.deps
      const ids = await desk.stillRunning()
      await call((client) => client.reportStillRunning({ computer: computer(), ids }))
    })
    this.look()
  }

  /** Rejects when the platform did not take it. */
  checked(check: LastCheck): Promise<void> {
    let sending = this.told.get(check)
    if (!sending) {
      sending = this.send(check)
      this.told.set(check, sending)
      // So that it can be tried again.
      sending.catch(() => this.told.delete(check))
    }
    return sending
  }

  private look(): void {
    if (!this.isConnected) return
    const { lastCheck } = this.deps.desk
    if (lastCheck) this.checked(lastCheck).catch(() => {})
    void this.inTurn(() => this.tellState())
  }

  private async send({ items, folderName }: LastCheck): Promise<void> {
    const { call, computer, clientId, activeRun, project } = this.deps
    const run = activeRun()
    const projectKey = run?.projectKey ?? (await project())
    if (projectKey === null) return
    const now = run && JSON.stringify([run.runId, items])
    if (now && now === this.known) return
    const about = run ? { run: { id: run.runId, clientId: clientId() } } : {}
    await call((client) => client.reportCheck(projectKey, { computer: computer(), folderName, items, ...about }))
    if (now) this.known = now
  }

  private async tellState(): Promise<void> {
    const { call, computer, activeRun, project, desk } = this.deps
    const { state } = desk
    if (!state) return
    const now = JSON.stringify(state)
    if (now === this.sentState) return
    if (this.place?.id !== state.id) {
      const projectKey = activeRun()?.projectKey ?? (await project())
      this.place = projectKey === null ? null : { id: state.id, projectKey }
    }
    if (!this.place) return
    const { projectKey } = this.place
    const { id, ...rest } = state
    const input: ReportEnvironmentInput = { ...rest, computer: computer() }
    await call((client) => client.reportEnvironment(projectKey, id, input))
    this.sentState = now
  }

  /** One after the other, so that an older state does not come last. */
  private inTurn(work: () => Promise<void>): Promise<void> {
    return (this.last = this.last.then(work).catch(() => {}))
  }
}
