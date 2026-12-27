// The smoke path without a browser: the real API and the real orchestrator take a story through a run, for a client
// that has only an access token, as the VS Code extension does.
import { eq } from 'drizzle-orm'
import { withDb } from '../apps/api/src/db/client.js'
import { users } from '../apps/api/src/db/schema.js'
import { databaseUrl } from './linkedRepository.ts'
import { API_URL, expect, test } from './vscodeWindow.ts'

test('the API and the orchestrator take a story through an approved run', async ({ request, baseURL, openWindow }) => {
  test.setTimeout(120_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const key = `A${Date.now().toString(36).toUpperCase().slice(-8)}`
  const plan = 'Add a passkey button to the sign-in page.'

  const userId = await test.step('sign in', async () => {
    const [admin] = await withDb(databaseUrl(), (db) =>
      db.select({ id: users.id }).from(users).where(eq(users.email, 'admin@adlc.local')),
    )
    expect(admin, 'The seeded admin. Run npm run db:seed.').toBeDefined()
    // The answer sets the session cookie, which `request` keeps.
    const response = await request.post('/api/auth/dev/sign-in', {
      form: { userId: admin!.id },
      headers: { origin: baseURL! },
      maxRedirects: 0,
    })
    expect(response.status()).toBe(303)
    return admin!.id
  })

  const vscode = await openWindow(request, key)
  /** Calls the API itself, not through the web app. */
  async function send<T>(method: 'GET' | 'POST', path: string, data?: object): Promise<T> {
    const headers = { authorization: `Bearer ${vscode.token}` }
    const response = await request.fetch(`${API_URL}/api/v1${path}`, { method, data, headers })
    const text = await response.text()
    expect(response.ok(), `${method} ${path}: ${text}`).toBe(true)
    return JSON.parse(text) as T
  }

  await test.step('create a project and a story', async () => {
    await send('POST', '/projects', { name: `Smoke ${key}`, key })
    await send('POST', `/projects/${key}/stories`, {
      title: 'Sign in with a passkey',
      acceptanceCriteria: ['Works on a phone'],
    })
  })

  const runId = await test.step('start a run', () => vscode.start(1))

  await test.step('hand in a plan, which then waits for a person', async () => {
    const step = await vscode.step(runId)
    expect(step).toMatchObject({ phase: 'plan', agentSlug: 'implementer', approvedPlan: null })
    expect(step.task).toContain(`${key}-1: Sign in with a passkey`)
    expect(step.task).toContain('Works on a phone')
    await vscode.submit(runId, step, { plan })
    // Until someone decides, there is nothing to do.
    await expect.poll(() => vscode.next(runId)).toEqual({ status: 'wait', runStatus: 'awaiting_approval' })
  })

  await test.step('approve the plan', async () => {
    const { run } = await vscode.run(runId)
    expect(run.pendingApproval).toMatchObject({ kind: 'plan', context: plan })
    const { stepId } = run.pendingApproval!
    await send('POST', `/projects/${key}/runs/${runId}/approval`, { stepId, approved: true, comment: 'Go on' })
  })

  await test.step('do the work and the review', async () => {
    const work = await vscode.step(runId)
    expect(work).toMatchObject({ phase: 'execute', agentSlug: 'implementer', approvedPlan: plan })
    await vscode.submit(runId, work, { output: 'Added the button', changedFiles: ['login.tsx'], toolCalls: 3 })
    const review = await vscode.step(runId)
    // The next agent works on what the one before it handed in.
    expect(review).toMatchObject({ phase: 'execute', agentSlug: 'reviewer', task: 'Added the button' })
    await vscode.submit(runId, review, { output: 'No problems found' })
  })

  await test.step('complete', async () => {
    await expect.poll(() => vscode.next(runId)).toEqual({ status: 'done', runStatus: 'completed' })
    const { run, steps } = await vscode.run(runId)
    expect(run).toMatchObject({ status: 'completed', error: null, pendingApproval: null, userId })
    expect(steps.filter(({ kind }) => kind === 'agent')).toMatchObject([
      {
        agentSlug: 'implementer',
        status: 'succeeded',
        plan,
        approval: { approved: true, comment: 'Go on', decidedBy: userId },
        output: 'Added the button',
        changedFiles: ['login.tsx'],
        toolCalls: 3,
      },
      { agentSlug: 'reviewer', status: 'succeeded', output: 'No problems found' },
    ])
    const { entries } = await send<{ entries: { kind: string }[] }>('GET', `/projects/${key}/stories/1/activity`)
    expect(entries.map(({ kind }) => kind)).toEqual(['run_finished', 'run_started', 'created'])
  })
})
