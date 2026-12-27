// Plays a window of the VS Code extension: it starts a run, claims it and does its steps, with the API client of the
// extension. The web app cannot start runs, so the smoke path needs one.
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import type { HarnessAssignment, NextAssignment, RunDetail, SubmitAssignmentInput } from '@adlc/contracts'
import { test as base, expect, type APIRequestContext } from '@playwright/test'
import { PlatformClient } from '../apps/extension/src/platform/client.js'

export const API_URL = 'http://127.0.0.1:4000'
const HARNESS = 'claude-code'
/** Plan, approval and work of one agent, then the review of another. It has no quality gate, which would need an AI. */
const WORKFLOW = 'Quick fix'
const STEP_TIMEOUT_MS = 30_000

export class VsCodeWindow {
  private readonly clientId = `e2e-${randomUUID()}`
  private readonly client: PlatformClient

  constructor(
    readonly token: string,
    private readonly projectKey: string,
  ) {
    this.client = new PlatformClient(API_URL, token, STEP_TIMEOUT_MS)
  }

  /** Starts a run on a story and claims it. Returns its id. */
  async start(storyNumber: number): Promise<string> {
    await this.client.windowOpen(this.clientId, [HARNESS])
    const { workflows } = await this.client.workflows(this.projectKey)
    const workflow = workflows.find(({ name }) => name === WORKFLOW)
    if (!workflow) throw new Error(`There is no workflow "${WORKFLOW}". Run npm run db:seed.`)
    const run = await this.client.startRun(this.projectKey, {
      workflowId: workflow.id,
      harness: HARNESS,
      storyNumber,
      clientId: this.clientId,
    })
    await this.client.claimRun(this.projectKey, run.id, this.clientId)
    return run.id
  }

  next(runId: string): Promise<NextAssignment> {
    return this.client.nextAssignment(this.projectKey, runId, { clientId: this.clientId, harness: HARNESS })
  }

  /** The next step, as soon as the orchestrator has it. */
  async step(runId: string): Promise<HarnessAssignment> {
    const end = Date.now() + STEP_TIMEOUT_MS
    for (;;) {
      const next = await this.next(runId)
      if (next.status === 'assignment') return next.assignment
      if (next.status !== 'wait' || Date.now() > end) {
        throw new Error(`Expected a step, but the orchestrator said ${JSON.stringify(next)}`)
      }
      await wait(250)
    }
  }

  async submit(runId: string, { id }: HarnessAssignment, result: Omit<SubmitAssignmentInput, 'clientId'>) {
    await this.client.submitAssignment(this.projectKey, runId, id, { clientId: this.clientId, ...result })
  }

  run(runId: string): Promise<RunDetail> {
    return this.client.run(this.projectKey, runId)
  }

  /** Leaves nothing behind that could take a run, or sign in. */
  async close(): Promise<void> {
    try {
      await this.client.windowClosed(this.clientId)
    } finally {
      await this.client.revokeToken()
    }
  }
}

interface Fixtures {
  /** Opens a window for the person who is signed in to the web app, with an access token as the extension has. */
  openWindow: (session: APIRequestContext, projectKey: string) => Promise<VsCodeWindow>
}

export const test = base.extend<Fixtures>({
  openWindow: async ({ baseURL }, use) => {
    const windows: VsCodeWindow[] = []
    await use(async (session, projectKey) => {
      const response = await session.post('/api/v1/tokens', {
        data: { name: `Smoke ${projectKey}`, expiresInDays: 30 },
        headers: { origin: baseURL! },
      })
      // Not the body: on success it holds the token.
      expect(response.status(), 'POST /tokens').toBe(201)
      const { token } = (await response.json()) as { token: string }
      const window = new VsCodeWindow(token, projectKey)
      windows.push(window)
      return window
    })
    const closed = await Promise.allSettled(windows.map((window) => window.close()))
    // The orchestrator may be what failed the test. That failure says more than this one.
    for (const result of closed) if (result.status === 'rejected') console.error(`Closing a window: ${result.reason}`)
  },
})
export { expect }
