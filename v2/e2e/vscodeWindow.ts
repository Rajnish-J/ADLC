// Plays a window of the VS Code extension: it starts a run, claims it and does its steps, with the API client of the
// extension. The web app cannot start runs, so the smoke path needs one.
import { randomUUID } from 'node:crypto'
import { setTimeout as wait } from 'node:timers/promises'
import {
  POLICY_SCANS,
  WINDOW_FEATURES,
  type CheckItem,
  type ContextPackageWithTexts,
  type HarnessAssignment,
  type NextAssignment,
  type RunChecks,
  type RunDetail,
  type SubmitAssignmentInput,
} from '@adlc/contracts'
import { test as base, expect, type APIRequestContext } from '@playwright/test'
import { PlatformClient } from '../apps/extension/src/platform/client.js'

export const API_URL = 'http://127.0.0.1:4000'
const HARNESS = 'claude-code'
/** Plan, approval and work of one agent, then the review of another. It has no quality gate, which would need an AI. */
const WORKFLOW = 'Quick fix'
const STEP_TIMEOUT_MS = 30_000

/** What the extension tells for the rules of the project: which files changed, and that nothing was found in them. */
const checksOf = (paths: readonly string[]): RunChecks => ({
  files: paths.map((path) => ({ path, oldPath: null, digest: 'e2e' })),
  fileCount: paths.length,
  scans: POLICY_SCANS.map((scan) => ({ scan, problem: null, findings: [], count: 0 })),
  actions: [],
  commandsSeen: true,
})

interface FailedTest {
  name: string
  file: string
  error: string
  /** What the server wrote meanwhile. */
  log: string
  /** Stands for the code that was tested. */
  treeHash?: string
}

export class VsCodeWindow {
  private readonly clientId = `e2e-${randomUUID()}`
  private readonly client: PlatformClient
  /** Another one for each window, as if each had its own. */
  private readonly computer = { key: randomUUID(), name: 'Laptop of the test', platform: 'linux' as const }

  constructor(
    readonly token: string,
    private readonly projectKey: string,
  ) {
    this.client = new PlatformClient(API_URL, token, STEP_TIMEOUT_MS)
  }

  /** Starts a run on a story and claims it. Returns its id. */
  async start(storyNumber: number, workflowName = WORKFLOW): Promise<string> {
    await this.client.windowOpen(this.clientId, [HARNESS], [...WINDOW_FEATURES])
    const { workflows } = await this.client.workflows(this.projectKey)
    const workflow = workflows.find(({ name }) => name === workflowName)
    if (!workflow) throw new Error(`There is no workflow "${workflowName}". Run npm run db:seed.`)
    const run = await this.client.startRun(this.projectKey, {
      workflowId: workflow.id,
      harness: HARNESS,
      storyNumber,
      clientId: this.clientId,
    })
    await this.client.claimRun(this.projectKey, run.id, this.clientId)
    return run.id
  }

  /** Does one try of a benchmark, up to what the tests of the task say about it. */
  async doTry(id: string, tryId: string, outcome: 'passed' | 'failed'): Promise<void> {
    await this.client.windowOpen(this.clientId, [HARNESS], [...WINDOW_FEATURES])
    const { run } = await this.client.startTry(this.projectKey, { id, tryId, clientId: this.clientId })
    await this.client.claimRun(this.projectKey, run.id, this.clientId)
    const end = Date.now() + 2 * STEP_TIMEOUT_MS
    for (;;) {
      const next = await this.next(run.id)
      if (next.status === 'assignment') {
        const { assignment } = next
        await this.submit(run.id, assignment, assignment.phase === 'plan' ? { plan: 'Try' } : { output: 'Done' })
      } else if (next.status !== 'wait') break
      if (Date.now() > end) throw new Error('The run of the try does not come to its end.')
      await wait(250)
    }
    const reason = outcome === 'passed' ? null : '"npm test" ended with code 1.'
    await this.client.finishTry(this.projectKey, { id, tryId, checks: { outcome, reason } })
  }

  /** Tells what a check of this computer found, for the run that waits for it when there is one. */
  async checked(items: CheckItem[], runId?: string): Promise<void> {
    const run = runId ? { run: { id: runId, clientId: this.clientId } } : {}
    await this.client.reportCheck(this.projectKey, { computer: this.computer, folderName: 'shop', items, ...run })
  }

  /** Tells that a service runs on this computer. */
  async servicesRun(id: string, runId: string): Promise<void> {
    await this.client.reportEnvironment(this.projectKey, id, {
      computer: this.computer,
      runId,
      folderName: 'shop',
      isOwn: false,
      status: 'running',
      services: [{ name: 'api', status: 'running', port: 4100 }],
      sharesDatabase: false,
      startedAt: new Date().toISOString(),
    })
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
    const checks = result.output === undefined ? {} : { checks: checksOf(result.changedFiles ?? []) }
    await this.client.submitAssignment(this.projectKey, runId, id, { clientId: this.clientId, ...checks, ...result })
  }

  /** What the step gets as its context. */
  context(runId: string, { id }: HarnessAssignment): Promise<ContextPackageWithTexts> {
    return this.client.contextForStep(this.projectKey, runId, { clientId: this.clientId, assignmentId: id })
  }

  /** Fetches the context of a step and records that the agent got it, as the extension does before the agent starts. */
  async takeContext(runId: string, step: HarnessAssignment): Promise<ContextPackageWithTexts> {
    const given = await this.context(runId, step)
    const { id: packageId, purpose, pieces, tokens } = given.package
    const about = { id: randomUUID(), at: new Date().toISOString(), stepId: step.stepId }
    const item = {
      ...about,
      type: 'context.given' as const,
      purpose,
      packageId,
      pieces: pieces.length,
      tokens,
      changed: 0,
    }
    await this.client.sendEvidence(this.projectKey, runId, { clientId: this.clientId, items: [item] })
    return given
  }

  /** Tells that the files of a step are saved, as the extension does when an agent begins it. */
  async saveFiles(runId: string, { stepId }: HarnessAssignment): Promise<void> {
    const item = { id: randomUUID(), type: 'files.saved' as const, at: new Date().toISOString(), stepId }
    await this.client.sendEvidence(this.projectKey, runId, { clientId: this.clientId, items: [item] })
  }

  /** Tells that the agent changed a file. */
  async editFile(runId: string, { stepId }: HarnessAssignment, path: string): Promise<void> {
    const item = {
      id: randomUUID(),
      type: 'tool.called' as const,
      at: new Date().toISOString(),
      stepId,
      tool: 'Edit',
      path,
    }
    await this.client.sendEvidence(this.projectKey, runId, { clientId: this.clientId, items: [item] })
  }

  /** Takes a run that tries again from a step, as a window does whose folder has the files of the step. */
  async takeRestored(runId: string): Promise<void> {
    await this.client.claimRun(this.projectKey, runId, this.clientId, true)
  }

  /** Sends a test run with one failed test, and the log around it, as the test runner of the extension does. */
  async failTest(runId: string, { stepId }: HarnessAssignment, failure: FailedTest): Promise<string> {
    const { name, file, error, log, treeHash = null } = failure
    const at = new Date().toISOString()
    const about = { at, stepId }
    await this.client.sendEvidence(this.projectKey, runId, {
      clientId: this.clientId,
      items: [
        { id: randomUUID(), type: 'log.captured', ...about, path: 'logs/server.log', content: log },
        { id: randomUUID(), type: 'test.finished', ...about, name, path: file, result: 'failed', content: error },
      ],
    })
    const { sessionId } = await this.client.addTestRun(this.projectKey, runId, {
      ...this.testRun(about, treeHash),
      counts: { passed: 1, failed: 1, skipped: 0, broken: 0 },
      exitCode: 1,
      results: [{ name, file, line: 27, status: 'failed', durationMs: 30_000, retries: 0, error }],
    })
    if (!sessionId) throw new Error('A failed test opened no debug session.')
    return sessionId
  }

  /** Sends a test run in which this test and all others passed. `treeHash` stands for the code that was tested. */
  async passTests(
    runId: string,
    { stepId }: HarnessAssignment,
    { name, file, treeHash }: { name: string; file: string; treeHash: string },
  ): Promise<void> {
    const about = { at: new Date().toISOString(), stepId }
    const item = {
      id: randomUUID(),
      type: 'test.finished' as const,
      ...about,
      name,
      path: file,
      result: 'passed' as const,
    }
    await this.client.sendEvidence(this.projectKey, runId, { clientId: this.clientId, items: [item] })
    await this.client.addTestRun(this.projectKey, runId, {
      ...this.testRun(about, treeHash),
      counts: { passed: 2, failed: 0, skipped: 0, broken: 0 },
      exitCode: 0,
      results: [{ name, file, line: null, status: 'passed', durationMs: 40, retries: 0 }],
    })
  }

  private testRun({ at, stepId }: { at: string; stepId: string }, treeHash: string | null) {
    return {
      clientId: this.clientId,
      id: randomUUID(),
      stepId,
      runner: 'vitest' as const,
      name: 'Unit tests',
      command: 'npm test',
      commitSha: null,
      treeHash,
      problem: null,
      isHealthy: null,
      isPartial: false,
      startedAt: at,
      finishedAt: at,
    }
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
