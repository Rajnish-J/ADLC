// A lead protects a folder. The run of a developer that changes it waits for the lead, and once the rule is stricter, the
// next one stops and says why.
import { MemberSchema, StorySchema } from '@adlc/contracts'
import { expect, test } from './vscodeWindow.ts'

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

const headers = { origin: 'http://localhost:3000' }

test('protect a folder, approve a run that changed it, and stop the next one', async ({
  page,
  browser,
  openWindow,
}) => {
  // It does two runs and visits several pages, and the first visit of each compiles it.
  test.setTimeout(240_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `P${id}`
  const main = page.locator('main')
  const governance = `/projects/${key}/quality/governance`
  const rules = main.getByRole('region', { name: 'Rules of the project' })

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1${path}`, { data, headers })
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true)
    return response
  }
  await post('/projects', { name: `Policies ${id}`, key })
  const added = await post(`/projects/${key}/members`, { email: 'developer@adlc.local', role: 'developer' })
  const { user: developer } = MemberSchema.parse(await added.json())
  for (const title of ['Change a table', 'Change it again']) {
    const { number, version } = StorySchema.parse(await (await post(`/projects/${key}/stories`, { title })).json())
    // A developer starts runs on their own stories.
    await post(`/projects/${key}/stories/${number}/assign`, { version, assigneeId: developer.id })
  }

  await test.step('protect a folder, and try the rule before it holds', async () => {
    await page.goto(governance)
    await expect(rules.getByText('Never put a password, key or token into a file.')).toBeVisible()
    await rules.getByRole('button', { name: 'Protect a folder' }).click()
    const dialog = page.getByRole('dialog')
    // The project has no repository to choose from.
    await dialog.getByText('Write a path instead').click()
    await dialog.getByLabel('Path', { exact: true }).fill('db/')
    await dialog.getByRole('button', { name: 'Add path' }).click()
    await dialog.getByRole('combobox', { name: 'Otherwise' }).click()
    await page.getByRole('option', { name: 'Ask a person' }).click()
    await dialog.getByRole('button', { name: 'Add', exact: true }).click()
    await expect(rules.getByText('Do not change db/. Otherwise a person has to approve it.')).toBeVisible()
    await rules.getByRole('button', { name: 'Try it on earlier runs' }).click()
    await expect(rules.getByText('No run has ended yet')).toBeVisible()
    await rules.getByRole('button', { name: 'Save the rules' }).click()
    await expect(page.getByText('The rules hold from now on.')).toBeVisible()
  })

  const context = await browser.newContext({ baseURL: 'http://localhost:3000' })
  const devi = await context.newPage()
  await devi.goto('/')
  await devi.getByRole('button', { name: 'Continue as Devi Developer' }).click()
  await expect(devi.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const vscode = await openWindow(devi.request, key)

  /** Up to the step that changes a file in the protected folder. */
  const changeTable = async (storyNumber: number) => {
    const runId = await vscode.start(storyNumber)
    await vscode.submit(runId, await vscode.step(runId), { plan: 'Add a column' })
    await expect.poll(async () => (await vscode.run(runId)).run.pendingApproval?.kind).toBe('plan')
    const { pendingApproval } = (await vscode.run(runId)).run
    await post(`/projects/${key}/runs/${runId}/approval`, {
      stepId: pendingApproval!.stepId,
      kind: 'plan',
      approved: true,
    })
    await vscode.submit(runId, await vscode.step(runId), { output: 'Done', changedFiles: ['db/1.sql'] })
    return runId
  }

  await test.step('the run waits, and the lead sees the rule and the file', async () => {
    const runId = await changeTable(1)
    await devi.goto(`/projects/${key}/workflow/runs/${runId}`)
    await expect(devi.getByText('Waiting for a lead, an owner or an org admin to decide.')).toBeVisible()
    await page.goto(`/projects/${key}/workflow/runs/${runId}`)
    const card = main.getByRole('region', { name: 'A rule needs your decision' })
    await expect(card.getByText('Do not change db/.')).toBeVisible()
    await expect(card.getByText('db/1.sql')).toBeVisible()
    await card.getByRole('button', { name: 'Approve', exact: true }).click()
    // It goes on with the review.
    await vscode.submit(runId, await vscode.step(runId), { output: 'Looks good', changedFiles: ['db/1.sql'] })
    await expect(main.getByText('completed', { exact: true }).first()).toBeVisible()
  })

  await test.step('make the rule stricter, after seeing which run it would have stopped', async () => {
    await page.goto(governance)
    await rules.getByRole('button', { name: 'Change: Do not change db/.' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('combobox', { name: 'Otherwise' }).click()
    await page.getByRole('option', { name: 'Stop the run' }).click()
    await dialog.getByRole('button', { name: 'Change', exact: true }).click()
    await rules.getByRole('button', { name: 'Try it on earlier runs' }).click()
    await expect(rules.getByText(/^Of the last run, /)).toBeVisible()
    await rules.getByRole('button', { name: 'Save the rules' }).click()
    await expect(page.getByText('The rules hold from now on.')).toBeVisible()
  })

  const stopped =
    await test.step('the next run stops, and the developer sees which rule, why and whom to ask', async () => {
      const runId = await changeTable(2)
      await devi.goto(`/projects/${key}/workflow/runs/${runId}`)
      const card = devi.locator('main').getByRole('region', { name: 'Rules' })
      await expect(card.getByText(/1 rule stopped this run/)).toBeVisible()
      await expect(card.getByText('Do not change db/.')).toBeVisible()
      await expect(card.getByText('db/1.sql')).toBeVisible()
      await expect(card.getByText(/ask Asha Admin for an exception/)).toBeVisible()
      return runId
    })

  await test.step('the lead makes an exception with a reason and an end, and ends it early', async () => {
    await page.goto(`${governance}?run=${stopped}`)
    await main.getByRole('button', { name: 'Make an exception for db/1.sql' }).first().click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel(/^Why/).fill('Agreed in the review')
    await dialog.getByRole('button', { name: 'Make the exception' }).click()
    await expect(main.getByText('Agreed in the review')).toBeVisible()
    await main.getByRole('button', { name: 'End now: db/1.sql' }).click()
    await page.getByRole('dialog').getByRole('button', { name: 'End now' }).click()
    await expect(main.getByText('Ended (1)')).toBeVisible()
  })

  await test.step('the activity of the project says who changed which rule', async () => {
    await page.goto(`/projects/${key}/activity`)
    await expect(
      main.getByText(/changed the rules for agents: "Do not change db\/\. Otherwise the run stops\."/),
    ).toBeVisible()
    await expect(main.getByText('ended the exception from a rule for db/1.sql')).toBeVisible()
  })
  await context.close()
})
