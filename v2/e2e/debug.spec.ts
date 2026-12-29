// From a failed test in a run to its rated and solved diagnosis. Needs no AI: the causes come from fixed rules.
import { expect, test } from './vscodeWindow.ts'

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

const LOG = 'Error: timeout exceeded when trying to connect'

test('a failed test leads to its cause, its evidence and a solution', async ({ page, openWindow }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(180_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `D${id}`
  const main = page.locator('main')
  const headers = { origin: 'http://localhost:3000' }

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  for (const [method, path, data] of [
    ['POST', '/projects', { name: `Debug ${id}`, key }],
    ['PATCH', `/projects/${key}`, { settings: { evidenceCapture: 'extended', evidenceToAi: false, evidenceDays: 14 } }],
    ['POST', `/projects/${key}/stories`, { title: 'Retry a payment' }],
  ] as const) {
    const response = await page.request.fetch(`/api/v1${path}`, { method, data, headers })
    expect(response.ok(), `${method} ${path}: ${await response.text()}`).toBe(true)
  }

  await test.step('a new project has the page, and says how it is tested', async () => {
    await page.goto(`/projects/${key}/debug`)
    await expect(main.getByText('Nothing has failed yet')).toBeVisible()
    await page.goto(`/projects/${key}/settings`)
    await main.getByRole('button', { name: 'Add command' }).click()
    const command = main.getByRole('group', { name: 'Command 1' })
    await command.getByRole('textbox', { name: 'Command' }).fill('npm test')
    await command.getByRole('textbox', { name: 'Name' }).fill('Unit tests')
    await main.getByRole('button', { name: 'Save test settings' }).click()
    await expect(page.getByText('Test settings updated')).toBeVisible()
  })

  const vscode = await openWindow(page.request, key)
  const runId = await vscode.start(1)
  await vscode.submit(runId, await vscode.step(runId), { plan: 'Release the client' })
  await page.goto(`/projects/${key}/workflow/runs/${runId}`)
  await main.getByRole('button', { name: 'Approve', exact: true }).click()
  const step = await vscode.step(runId)
  await vscode.failTest(runId, step, {
    name: 'Checkout > retries a payment',
    file: 'src/retry.test.ts',
    error: 'AssertionError: expected 500 to be 200',
    log: LOG,
  })
  await vscode.submit(runId, step, { error: 'The tests fail.' })

  await test.step('the page of the run leads to the cause, without a reload', async () => {
    const why = main.getByRole('region', { name: 'Why something failed' })
    await expect(why.getByText('to look at')).toBeVisible()
    await why.getByRole('link').click()
    await expect(page).toHaveURL(new RegExp(`/projects/${key}/debug/[0-9a-f-]+$`))
    await expect(main.getByText('No AI analysis')).toBeVisible()
  })

  await test.step('a citation shows its piece of evidence', async () => {
    const line = main
      .getByRole('region', { name: 'Timeline' })
      .getByRole('button', { name: /server log: .*timeout exceeded/ })
    const number = /\[(\d+)\]/.exec((await line.textContent())!)![1]!
    await main.getByRole('button', { name: `Evidence ${number} for cause 1`, exact: true }).click()
    await expect(main.getByRole('region', { name: `Evidence ${number}`, exact: true }).locator('pre')).toHaveText(LOG)
  })

  await test.step('rate and solve it', async () => {
    await main
      .getByRole('button', { name: /^This was the cause/ })
      .first()
      .click()
    await expect(main.getByText('this was the cause', { exact: true })).toBeVisible()
    await main.getByRole('button', { name: 'Solved' }).click()
    const dialog = page.getByRole('dialog', { name: 'What solved it?' })
    await dialog.getByLabel('Solution').fill('Released the client in "finally".')
    await dialog.getByRole('button', { name: 'Mark as solved' }).click()
    await expect(main.getByText('Released the client in "finally".')).toBeVisible()
    await expect(main.getByRole('button', { name: 'Solved' })).toBeHidden()
  })

  await test.step('it is in the list, and proposed for the memory', async () => {
    await page.goto(`/projects/${key}/debug`)
    await main.getByRole('combobox', { name: 'Status' }).click()
    await page.getByRole('option', { name: 'solved', exact: true }).click()
    await expect(page).toHaveURL(/status=resolved/)
    await expect(main.getByRole('link', { name: 'Checkout > retries a payment' })).toBeVisible()
    await page.goto(`/projects/${key}/memory`)
    await expect(main.getByText('Solved: Checkout > retries a payment')).toBeVisible()
  })
})
