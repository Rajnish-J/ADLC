// From a failed run to what the agent did just before, to a new run from the same step, and to the two next to each other.
import { expect, test } from './vscodeWindow.ts'

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

test('a failed run is played back, tried again from a step and compared', async ({ page, openWindow }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(180_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `R${id}`
  const main = page.locator('main')
  const details = main.getByRole('complementary', { name: 'Details' })
  const headers = { origin: 'http://localhost:3000' }

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  for (const [method, path, data] of [
    ['POST', '/projects', { name: `Recordings ${id}`, key }],
    ['PATCH', `/projects/${key}`, { settings: { evidenceCapture: 'extended', evidenceToAi: false, evidenceDays: 14 } }],
    ['POST', `/projects/${key}/stories`, { title: 'Retry a payment' }],
  ] as const) {
    const response = await page.request.fetch(`/api/v1${path}`, { method, data, headers })
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true)
  }

  await test.step('a new project has the page', async () => {
    await page.goto(`/projects/${key}/recordings`)
    await expect(main.getByText('Nothing is recorded yet')).toBeVisible()
  })

  const vscode = await openWindow(page.request, key)
  const approvePlan = async (runId: string) => {
    await vscode.submit(runId, await vscode.step(runId), { plan: 'Release the client' })
    await page.goto(`/projects/${key}/workflow/runs/${runId}`)
    await main.getByRole('button', { name: 'Approve', exact: true }).click()
    return vscode.step(runId)
  }
  const first = await vscode.start(1)
  const step = await approvePlan(first)
  await vscode.saveFiles(first, step)
  await vscode.editFile(first, step, 'src/retry.ts')
  await vscode.failTest(first, step, {
    name: 'Checkout > retries a payment',
    file: 'src/retry.test.ts',
    error: 'AssertionError: expected 500 to be 200',
    log: 'Error: timeout exceeded when trying to connect',
  })
  await vscode.submit(first, step, { error: 'The tests fail.' })

  await test.step('two clicks lead from the failed run to the event before the failure', async () => {
    await expect(main.getByText('failed', { exact: true }).first()).toBeVisible()
    await main.getByRole('link', { name: 'Open the recording', exact: true }).click()
    await expect(details.getByRole('heading', { name: 'Step ended: failed' })).toBeVisible()
    await main.getByRole('button', { name: 'Back', exact: true }).click()
    await expect(details.getByRole('heading', { name: 'Step ended: failed' })).toBeHidden()
  })

  await test.step('the run in short says what went wrong', async () => {
    await main.getByText('The run in short').click()
    await expect(main.getByText('What went wrong')).toBeVisible()
    await expect(main.getByText(/The tests fail\./).first()).toBeVisible()
  })

  await test.step('a link to a moment opens exactly there, with its output', async () => {
    await main.getByLabel('Search').fill('retries payment')
    await main.getByRole('treeitem', { name: /Checkout > retries a payment: failed/ }).click()
    await expect(page).toHaveURL(/\?at=\d+$/)
    await page.goto(page.url())
    await expect(details.getByRole('heading', { name: 'Checkout > retries a payment: failed' })).toBeVisible()
    await expect(details.getByText('AssertionError: expected 500 to be 200')).toBeVisible()
  })

  const second = await test.step('try again from the step', async () => {
    await page.goto(`/projects/${key}/recordings/${first}?step=${step.stepId}`)
    await details.getByRole('button', { name: 'Try again from here' }).click()
    const dialog = page.getByRole('dialog', { name: /^Try again from/ })
    await expect(dialog.getByText('The agent may do something else this time.')).toBeVisible()
    await dialog.getByLabel('What to do differently').fill('Release the client in "finally".')
    await dialog.getByRole('button', { name: 'Start the new run' }).click()
    await dialog.getByRole('button', { name: 'See the new run' }).click()
    await expect(page).toHaveURL(new RegExp(`/projects/${key}/workflow/runs/(?!${first})[0-9a-f-]+$`))
    return page.url().split('/').at(-1)!
  })
  await vscode.takeRestored(second)
  await vscode.submit(second, await approvePlan(second), { error: 'Still not done.' })

  await test.step('compare the two', async () => {
    await page.goto(`/projects/${key}/recordings`)
    await main
      .getByRole('link', { name: /^Compare / })
      .first()
      .click()
    // The list before it has links with the same names.
    await expect(main.getByText('Pick the run to put next to')).toBeVisible()
    await main
      .getByRole('listitem')
      .getByRole('link', { name: /Retry a payment/ })
      .click()
    await expect(page).toHaveURL(new RegExp(`compare\\?a=${first}&b=${second}$`))
    await expect(main.getByRole('heading', { name: /^They went apart in/ })).toBeVisible()
    await main.getByRole('link', { name: 'Open this moment' }).first().click()
    await expect(details.getByRole('heading')).toBeVisible()
  })
})
