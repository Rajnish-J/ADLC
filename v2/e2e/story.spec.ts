// One story through everything: context, a failed test and its cause, a rule that asks a lead, the recording and the
// scorecard. Once in the browser with an AI provider, and once through the API without one.
import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import {
  DebugSessionDetailSchema,
  MemberSchema,
  ScoredRunListSchema,
  StorySchema,
  type HarnessAssignment,
  type RunDetail,
  type RunEvent,
} from '@adlc/contracts'
import type { APIRequestContext, Locator, Page } from '@playwright/test'
import { withDb } from '../apps/api/src/db/client.js'
import { users } from '../apps/api/src/db/schema.js'
import { FAKE_CAUSE } from './fakeAiSettings.ts'
import { databaseUrl, linkRepository } from './linkedRepository.ts'
import { API_URL, expect, test, type VsCodeWindow } from './vscodeWindow.ts'

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

const WORKFLOW = 'Implement, test and fix'
const STORY = 'Retry a failed payment'
const CODE = 'src/payments/service.ts'
const TABLE = 'db/payments.sql'
const TEST = { name: 'Payments > retries a failed payment', file: 'src/payments/service.test.ts' }
const LOG = 'Error: timeout exceeded when trying to connect'
/** What the fixed rules say about that line. */
const RULE_CAUSE = 'The database has no free connection'
const FILES = {
  'README.md': '# Shop\n',
  [CODE]:
    'export class PaymentService {\n  charge(amount: number): number {\n    return amount\n  }\n\n' +
    '  retryFailedPayment(amount: number): number {\n    return this.charge(amount)\n  }\n}\n',
  [TEST.file]:
    "import { PaymentService } from './service.ts'\n\nit('retries', () => {\n  new PaymentService().charge(1)\n})\n",
  [TABLE]: 'CREATE TABLE payments (id uuid PRIMARY KEY);\n',
}
/** They stand for the code after each step. The gate looks only at tests that ran on the code that was handed in. */
const BROKEN = 'a'.repeat(40)
const FIXED = 'b'.repeat(40)

const settings = (evidenceToAi: boolean) => ({
  evidenceCapture: 'extended',
  evidenceDays: 14,
  evidenceToAi,
  testing: { commands: [{ name: 'Unit tests', runner: 'vitest', command: 'npm test' }] },
})

/** Projects cannot be deleted, so every run makes one of its own. */
const newId = () => Date.now().toString(36).toUpperCase().slice(-8)

type Send = (method: 'POST' | 'PATCH', path: string, data: object) => Promise<unknown>

/** Adds the developer and their story. A developer starts runs on their own stories. */
async function addStory(send: Send, project: string): Promise<void> {
  const member = await send('POST', `${project}/members`, { email: 'developer@adlc.local', role: 'developer' })
  const input = { title: STORY, description: 'With the payment service.' }
  const { number, version } = StorySchema.parse(await send('POST', `${project}/stories`, input))
  const assigneeId = MemberSchema.parse(member).user.id
  await send('POST', `${project}/stories/${number}/assign`, { version, assigneeId })
}

/** The next step, once the platform has noted everything that came before it. So the order of the events is certain. */
async function begin(vscode: VsCodeWindow, runId: string): Promise<HarnessAssignment> {
  const step = await vscode.step(runId)
  const isApproved = step.nodeId === 'implement' && step.phase === 'execute'
  await expect
    .poll(async () => {
      const saved = (await vscode.run(runId)).steps.find(({ stepId }) => stepId === step.stepId)
      return saved !== undefined && (!isApproved || saved.approval !== null)
    })
    .toBe(true)
  return step
}

/** Starts the run and hands in the plan. The step has its context package. */
async function plan(vscode: VsCodeWindow): Promise<string> {
  const runId = await vscode.start(1, WORKFLOW)
  const step = await begin(vscode, runId)
  expect(step).toMatchObject({ phase: 'plan', nodeId: 'implement' })
  // The code index is built in the background.
  let paths: string[] = []
  await expect(async () => {
    const { package: given } = await vscode.takeContext(runId, step)
    paths = given.pieces.map((piece) => ('path' in piece ? (piece.path ?? '') : ''))
  }).toPass({ timeout: 30_000 })
  expect(paths).toContain(CODE)
  await vscode.submit(runId, step, { plan: 'Charge again when a payment fails' })
  return runId
}

/** The agent breaks a test and hands in its work anyway. Returns the debug session. */
async function breakTest(vscode: VsCodeWindow, runId: string): Promise<string> {
  const step = await begin(vscode, runId)
  expect(step).toMatchObject({ phase: 'execute', nodeId: 'implement' })
  await vscode.takeContext(runId, step)
  await vscode.editFile(runId, step, CODE)
  const failure = { ...TEST, error: 'AssertionError: expected 500 to be 200', log: LOG, treeHash: BROKEN }
  const sessionId = await vscode.failTest(runId, step, failure)
  await vscode.submit(runId, step, { output: 'Retries now', changedFiles: [CODE], treeHash: BROKEN })
  return sessionId
}

/** The agent fixes it with the diagnosis, and changes a protected file on the way. */
async function fix(vscode: VsCodeWindow, runId: string, sessionId: string, cause: string): Promise<void> {
  const step = await begin(vscode, runId)
  expect(step).toMatchObject({ phase: 'execute', nodeId: 'fix' })
  expect(step.findings).toContain(sessionId)
  expect(step.findings).toContain(cause)
  expect(step.findings).toContain(LOG)
  await vscode.takeContext(runId, step)
  await vscode.editFile(runId, step, TABLE)
  await vscode.passTests(runId, step, { ...TEST, treeHash: FIXED })
  await vscode.submit(runId, step, { output: 'Released it', changedFiles: [CODE, TABLE], treeHash: FIXED })
}

async function review(vscode: VsCodeWindow, runId: string): Promise<void> {
  const step = await begin(vscode, runId)
  expect(step).toMatchObject({ phase: 'execute', nodeId: 'review' })
  await vscode.submit(runId, step, { output: 'Looks good', changedFiles: [CODE, TABLE], treeHash: FIXED })
  await expect.poll(() => vscode.next(runId)).toEqual({ status: 'done', runStatus: 'completed' })
}

/** What the path is about, in the order in which it is recorded. */
function storyOf(events: RunEvent[]): string[] {
  const said = ({ type, data }: RunEvent) => {
    switch (type) {
      case 'context.given':
        return 'context'
      case 'approval.requested':
        return `asks: ${String(data.kind)}`
      case 'approval.decided':
        return data.approved ? 'approved' : 'rejected'
      case 'test.finished':
        return `test ${String(data.result)}`
      case 'gate.evaluated':
        return data.pass ? 'gate passed' : 'gate refused'
      default:
        return null
    }
  }
  return [...events]
    .sort((a, b) => a.seq - b.seq)
    .map(said)
    .filter((text) => text !== null)
}
const EVERYTHING = [
  ...['context', 'asks: plan', 'approved'],
  ...['context', 'test failed', 'gate refused'],
  ...['context', 'test passed', 'asks: policy', 'approved', 'gate passed'],
]

function expectFinished({ run, steps, events, policyResults }: RunDetail, leadId: string): void {
  expect(run).toMatchObject({ status: 'completed', error: null, pendingApproval: null })
  expect(storyOf(events)).toEqual(EVERYTHING)
  expect(steps.filter(({ kind }) => kind === 'agent').map(({ nodeId }) => nodeId)).toEqual([
    'implement',
    'fix',
    'review',
  ])
  expect(policyResults).toContainEqual(expect.objectContaining({ outcome: 'found', decision: 'approved' }))
  const decided = events.filter(({ type }) => type === 'approval.decided')
  expect(decided.map(({ data }) => data.decidedBy)).toEqual([leadId, leadId])
}

/** Follows a link of a page to where it leads. */
async function follow(page: Page, link: Locator, to: RegExp): Promise<void> {
  await link.click()
  await expect(page).toHaveURL(to)
}

test('a story goes through every feature, and each page leads to the next', async ({ page, browser, openWindow }) => {
  // It visits nearly every page of a project, and the first visit of each compiles it.
  test.setTimeout(360_000)
  const id = newId()
  const key = `T${id}`
  const project = `/projects/${key}`
  const main = page.locator('main')

  await test.step('make a project, which has every feature at once', async () => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
    await page.goto('/projects')
    await page.getByRole('button', { name: 'New project' }).click()
    const dialog = page.getByRole('dialog', { name: 'New project' })
    await dialog.getByLabel('Name').fill(`Story ${id}`)
    await dialog.getByLabel('Key').fill(key)
    await dialog.getByRole('button', { name: 'Create project' }).click()
    await expect(page).toHaveURL(project)

    const tabs = page.getByRole('navigation', { name: 'Project', exact: true })
    await follow(page, tabs.getByRole('link', { name: 'Insights' }), /\/debug$/)
    await expect(main.getByText('Nothing has failed yet')).toBeVisible()
    const insights = page.getByRole('navigation', { name: 'Insights', exact: true })
    await follow(page, insights.getByRole('link', { name: 'Context' }), /\/context$/)
    await expect(main.getByText('No repository linked')).toBeVisible()
    await follow(page, insights.getByRole('link', { name: 'Recordings' }), /\/recordings$/)
    await expect(main.getByText('Nothing is recorded yet')).toBeVisible()
    await follow(page, insights.getByRole('link', { name: 'Quality' }), /\/quality\/scorecards$/)
    await expect(main.getByText('No run has ended in this time')).toBeVisible()
    await follow(page, main.getByRole('link', { name: 'Benchmarks', exact: true }), /\/quality\/benchmarks$/)
    await follow(page, main.getByRole('link', { name: 'Governance', exact: true }), /\/quality\/governance$/)
    await expect(main.getByText('Never put a password, key or token into a file.')).toBeVisible()
  })

  const send: Send = async (method, path, data) => {
    const headers = { origin: 'http://localhost:3000' }
    const response = await page.request.fetch(`/api/v1${path}`, { method, data, headers })
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true)
    return response.json()
  }
  await send('PATCH', project, { settings: settings(true) })
  await addStory(send, project)

  const context = await browser.newContext({ baseURL: 'http://localhost:3000' })
  const unlink = await linkRepository(key, FILES)
  try {
    const rebuilt = await page.request.post(`/api/v1${project}/context/rebuild`, {
      data: {},
      headers: { origin: 'http://localhost:3000' },
    })
    expect(rebuilt.ok(), `rebuild: ${await rebuilt.text()}`).toBe(true)

    await test.step('protect a folder of the repository', async () => {
      await page.goto(`${project}/quality/governance`)
      const rules = main.getByRole('region', { name: 'Rules of the project' })
      await rules.getByRole('button', { name: 'Protect a folder' }).click()
      const dialog = page.getByRole('dialog')
      await dialog.getByRole('combobox', { name: 'Folder or file' }).fill('db')
      await page.getByRole('option', { name: 'db/', exact: true }).click()
      await dialog.getByRole('combobox', { name: 'Otherwise' }).click()
      await page.getByRole('option', { name: 'Ask a person' }).click()
      await dialog.getByRole('button', { name: 'Add', exact: true }).click()
      await rules.getByRole('button', { name: 'Save the rules' }).click()
      await expect(page.getByText('The rules hold from now on.')).toBeVisible()
    })

    await test.step('see what an agent will know about the story', async () => {
      await page.goto(`${project}/stories/1`)
      await follow(page, main.getByRole('link', { name: 'Context', exact: true }), /\/context\?/)
      await main.getByRole('button', { name: 'Show the package' }).click()
      const first = main.getByRole('region', { name: 'Change here, most likely' })
      await expect(first.getByText(CODE).first()).toBeVisible()
    })

    const devi = await context.newPage()
    await devi.goto('/')
    await devi.getByRole('button', { name: 'Continue as Devi Developer' }).click()
    await expect(devi.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
    const vscode = await openWindow(devi.request, key)

    const runId = await test.step('start a run, whose first step gets its context, and approve the plan', async () => {
      const runId = await plan(vscode)
      await page.goto(`${project}/workflow/runs/${runId}`)
      const card = main.getByRole('region', { name: 'Plan to approve' })
      await card.getByRole('button', { name: 'Approve', exact: true }).click()
      await expect(main.getByText('Approved by Asha Admin')).toBeVisible()
      return runId
    })
    const runPage = `${project}/workflow/runs/${runId}`

    const sessionId = await test.step('the agent breaks a test, and the cause is found', async () => {
      const sessionId = await breakTest(vscode, runId)
      // The page of the run follows it without a reload.
      const why = main.getByRole('region', { name: 'Why something failed' })
      await follow(page, why.getByRole('link', { name: FAKE_CAUSE }), new RegExp(`/debug/${sessionId}$`))
      await expect(main.getByText(FAKE_CAUSE).first()).toBeVisible()
      await expect(main.getByText('No AI analysis')).toBeHidden()
      return sessionId
    })

    await test.step('the gate sends it back with the cause, and a rule stops the fix until a lead decides', async () => {
      await fix(vscode, runId, sessionId, FAKE_CAUSE)
      await follow(page, main.getByRole('button', { name: 'Open the run' }), new RegExp(`${runPage}$`))
      const card = main.getByRole('region', { name: 'A rule needs your decision' })
      await expect(card.getByText('Do not change db/.')).toBeVisible()
      await expect(card.getByText(TABLE)).toBeVisible()
      await devi.goto(runPage)
      await expect(devi.getByText('Waiting for a lead, an owner or an org admin to decide.')).toBeVisible()
      await card.getByRole('button', { name: 'Approve', exact: true }).click()
    })

    const { user: lead } = (await (await page.request.get('/api/v1/me')).json()) as { user: { id: string } }
    await test.step('the run finishes', async () => {
      await review(vscode, runId)
      await expect(main.getByText('completed', { exact: true }).first()).toBeVisible()
      expectFinished(await vscode.run(runId), lead.id)
    })

    await test.step('its recording shows all of it in order', async () => {
      const recording = new RegExp(`/recordings/${runId}$`)
      await follow(page, main.getByRole('link', { name: 'Open the recording', exact: true }), recording)
      await main.getByRole('combobox', { name: 'Show' }).click()
      await page.getByRole('option', { name: 'Plans, approvals and gates' }).click()
      await expect(main.getByRole('tree', { name: 'What happened' })).toHaveText(
        /Plan submitted.*Approved.*Gate not passed.*Approval requested.*Approved.*Gate passed/s,
      )
    })

    await test.step('the scorecard counts it, with one rework', async () => {
      await page.goto(`${project}/quality/scorecards`)
      await follow(
        page,
        main.getByRole('link', { name: /^Rework, All runs: .*See the runs$/ }),
        /\/scorecards\/rework(\?|$)/,
      )
      const runs = main.getByRole('region', { name: 'The runs behind it' })
      await expect(runs).toContainText('1 run with data.')
      await expect(runs).toContainText('Rework: 1')
      await follow(page, runs.getByRole('link', { name: new RegExp(`^${WORKFLOW}`) }), /\/recordings\//)
    })

    await test.step('the links of a recording', async () => {
      const recording = `${project}/recordings/${runId}`
      const tree = main.getByRole('tree', { name: 'What happened' })
      const details = main.getByRole('complementary', { name: 'Details' })
      await page.goto(recording)
      await tree.getByRole('treeitem', { name: 'Context given to the agent' }).first().click()
      await follow(page, details.getByRole('link', { name: 'See what the agent got' }), /\/context\?.*package=/)
      await expect(main.getByText(/as a step of a run got it/)).toBeVisible()
      await page.goto(recording)
      await main.getByLabel('Search').fill('failed payment')
      await tree.getByRole('treeitem', { name: `${TEST.name}: failed` }).click()
      await follow(page, details.getByRole('link', { name: 'Why did it fail?' }), /\/debug\?.*run=/)
      await follow(page, main.getByRole('link', { name: TEST.name }).first(), new RegExp(`/debug/${sessionId}$`))
      await follow(
        page,
        main.getByRole('button', { name: 'Open the recording' }),
        /\/recordings\/[0-9a-f-]+(\?at=\d+)?$/,
      )
      await follow(page, main.getByRole('button', { name: 'Open the story' }), /\/stories\/1$/)
      await page.goto(recording)
      await follow(page, main.getByRole('button', { name: 'Open the run' }), new RegExp(`${runPage}$`))
    })

    await test.step('the links of a run', async () => {
      for (const [link, to] of [
        [main.getByRole('link', { name: 'See what it got' }).first(), /\/context\?.*package=/],
        [main.getByRole('link', { name: 'Why the tests failed' }), new RegExp(`/debug/${sessionId}$`)],
        [main.getByRole('link', { name: 'Open Fix in the recording' }), /\/recordings\/.*\?step=/],
        [main.getByRole('link', { name: 'Change the rules or make an exception' }), /\/quality\/governance\?run=/],
      ] as const) {
        await page.goto(runPage)
        await follow(page, link, to)
      }
      // From the rule that found something back to the run.
      await follow(page, main.getByRole('link', { name: WORKFLOW }).first(), new RegExp(`${runPage}$`))
      const insights = main.getByRole('region', { name: 'Insights' })
      for (const [name, to] of [
        ['Debug', /\/debug\?run=/],
        ['Context', /\/context\?run=/],
        ['Recordings', new RegExp(`/recordings/${runId}$`)],
        ['Quality', /\/quality\/governance\?run=/],
      ] as const) {
        await page.goto(runPage)
        await follow(page, insights.getByRole('link', { name, exact: true }), to)
      }
      await page.goto(`${project}/context?run=${runId}`)
      const packages = main.getByRole('region', { name: 'Context of the run' })
      await follow(page, packages.getByRole('link').first(), /\/context\?.*package=/)
      await follow(page, main.getByRole('link', { name: new RegExp(`^${CODE}`) }).first(), /\/code/)
      await expect(page.getByRole('region', { name: CODE })).toBeVisible()
    })
  } finally {
    await unlink()
    await context.close()
  }
})

test('the same story without an AI provider, through the API', async ({ request, playwright, baseURL, openWindow }) => {
  test.setTimeout(180_000)
  const id = newId()
  const key = `U${id}`

  const signIn = async (session: APIRequestContext, email: string) => {
    const [user] = await withDb(databaseUrl(), (db) =>
      db.select({ id: users.id }).from(users).where(eq(users.email, email)),
    )
    expect(user, `The seeded user ${email}. Run npm run db:seed.`).toBeDefined()
    // The answer sets the session cookie, which the session keeps.
    const response = await session.post('/api/auth/dev/sign-in', {
      form: { userId: user!.id },
      headers: { origin: baseURL! },
      maxRedirects: 0,
    })
    expect(response.status()).toBe(303)
    return user!.id
  }
  const leadId = await signIn(request, 'admin@adlc.local')
  const lead = await openWindow(request, key)
  /** Calls the API itself as the lead, not through the web app. */
  async function send(method: 'GET' | 'POST' | 'PUT' | 'PATCH', path: string, data?: object): Promise<unknown> {
    const headers = { authorization: `Bearer ${lead.token}` }
    const response = await request.fetch(`${API_URL}/api/v1${path}`, { method, data, headers })
    const text = await response.text()
    expect(response.ok(), `${method} ${path}: ${text}`).toBe(true)
    return text ? JSON.parse(text) : null
  }
  const project = `/projects/${key}`

  await test.step('a new project has every feature at once', async () => {
    await send('POST', '/projects', { name: `Story ${id}`, key })
    for (const path of [
      'debug/sessions',
      'context',
      'recordings',
      'quality/scorecard?days=30&by=harness',
      'quality/benchmarks',
      'policies',
      'guidelines',
    ]) {
      await send('GET', `${project}/${path}`)
    }
  })

  await send('PATCH', project, { settings: settings(false) })
  await addStory(send, project)
  const rule = { id: randomUUID(), effect: 'approval', kind: 'protected_paths', paths: ['db/'] }
  await send('PUT', `${project}/policies`, { rules: [rule], version: 0 })

  const developer = await playwright.request.newContext({ baseURL: baseURL! })
  const unlink = await linkRepository(key, FILES)
  try {
    await send('POST', `${project}/context/rebuild`, {})
    await signIn(developer, 'developer@adlc.local')
    const vscode = await openWindow(developer, key)
    const approve = async (runId: string, kind: 'plan' | 'policy') => {
      await expect.poll(async () => (await vscode.run(runId)).run.pendingApproval?.kind).toBe(kind)
      const { stepId } = (await vscode.run(runId)).run.pendingApproval!
      await send('POST', `${project}/runs/${runId}/approval`, { stepId, kind, approved: true })
    }

    const runId = await test.step('start a run, whose first step gets its context', () => plan(vscode))
    await approve(runId, 'plan')
    const sessionId = await test.step('the agent breaks a test', () => breakTest(vscode, runId))
    await test.step('the fix gets the cause that the fixed rules found', () =>
      fix(vscode, runId, sessionId, RULE_CAUSE))
    await approve(runId, 'policy')
    await test.step('the run finishes, and its recording has all of it in order', async () => {
      await review(vscode, runId)
      expectFinished(await vscode.run(runId), leadId)
    })

    await test.step('the diagnosis says that no AI was asked', async () => {
      const { diagnoses } = DebugSessionDetailSchema.parse(await send('GET', `${project}/debug/sessions/${sessionId}`))
      expect(diagnoses[0]).toMatchObject({ model: null, noAiReason: 'not_allowed' })
      expect(diagnoses[0]!.causes[0]!.title).toBe(RULE_CAUSE)
    })
    await test.step('the scorecard counts it, with one rework', async () => {
      const path = `${project}/quality/scorecard/runs?days=30&by=harness&measure=rework`
      const { runs } = ScoredRunListSchema.parse(await send('GET', path))
      expect(runs).toMatchObject([{ id: runId, status: 'completed', value: 1 }])
    })
  } finally {
    await unlink()
    await developer.dispose()
  }
})
