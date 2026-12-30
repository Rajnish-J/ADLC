// From a new project to a benchmark with its result, and from a try that failed to its recording. The coding agent is made
// up, so nothing here says which one is better.
import { BenchmarkDetailSchema } from '@adlc/contracts'
import { expect, test } from './vscodeWindow.ts'

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

const headers = { origin: 'http://localhost:3000' }
const TASK = {
  title: 'Retry a payment',
  text: 'Try again when the provider does not answer.',
  startCommit: 'a'.repeat(40),
  solutionCommit: 'b'.repeat(40),
  testFiles: ['src/retry.test.ts'],
  prepare: [],
  commands: ['npm test'],
  check: { startFailed: true, solutionPassed: true },
}

test('make a benchmark, read its result and open the recording of a try', async ({ page, openWindow }) => {
  // It does two runs and visits several pages, and the first visit of each compiles it.
  test.setTimeout(240_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `Q${id}`
  const main = page.locator('main')

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()

  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1${path}`, { data, headers })
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true)
  }
  await post('/projects', { name: `Quality ${id}`, key })

  await test.step('a new project has the pages, and says what they need', async () => {
    await page.goto(`/projects/${key}/quality`)
    await expect(page).toHaveURL(new RegExp(`/projects/${key}/quality/scorecards$`))
    await expect(main.getByText('No run has ended in this time')).toBeVisible()
    await main.getByRole('link', { name: 'Benchmarks', exact: true }).click()
    await expect(main.getByText('No benchmark yet')).toBeVisible()
  })

  await post(`/projects/${key}/quality/tasks`, TASK)

  const benchmarkId = await test.step('make a benchmark in four steps', async () => {
    await page.goto(`/projects/${key}/quality/benchmarks`)
    await main.getByRole('button', { name: 'New benchmark' }).click()
    const next = main.getByRole('button', { name: 'Next', exact: true })
    await main.getByRole('checkbox', { name: /Retry a payment/ }).click()
    await next.click()
    await main.getByRole('button', { name: 'Remove setup 2' }).click()
    await main.getByRole('combobox', { name: 'Workflow' }).click()
    await page.getByRole('option', { name: 'Quick fix' }).click()
    await next.click()
    await main.getByRole('combobox', { name: 'Tries of each task with each setup' }).click()
    await page.getByRole('option', { name: '2 tries' }).click()
    await next.click()
    await main.getByLabel('Name').fill('How often is it solved?')
    await main.getByRole('button', { name: /^Make it with 2 runs/ }).click()
    await expect(page).toHaveURL(new RegExp(`/projects/${key}/quality/benchmarks/[0-9a-f-]{36}$`))
    await expect(main.getByText('There is no result yet.')).toBeVisible()
    return page.url().split('/').at(-1)!
  })

  const path = `/projects/${key}/quality/benchmarks/${benchmarkId}`
  await post(`${path}/start`, {})
  const response = await page.request.get(`/api/v1${path}`)
  const { tries } = BenchmarkDetailSchema.parse(await response.json())
  const vscode = await openWindow(page.request, key)
  await vscode.doTry(benchmarkId, tries[0]!.id, 'passed')
  await expect(main.getByText('1 of 2 tries are done, so nothing can be concluded yet.')).toBeVisible()
  await vscode.doTry(benchmarkId, tries[1]!.id, 'failed')

  await test.step('the result says what can and cannot be concluded', async () => {
    const conclusion = main.getByRole('region', { name: 'What can be concluded' })
    await expect(conclusion.getByText('Claude Code solved 1 of 2 tries.')).toBeVisible()
    await expect(conclusion.getByText(/Nothing was compared/)).toBeVisible()
  })

  await test.step('one click leads from the failed try to its recording', async () => {
    await main
      .getByRole('link', { name: /not solved.*Open its recording/ })
      .first()
      .click()
    await expect(page).toHaveURL(new RegExp(`/projects/${key}/recordings/[0-9a-f-]{36}$`))
  })

  await test.step('the runs of the benchmark are not in the scorecard', async () => {
    await page.goto(`/projects/${key}/quality/scorecards`)
    await expect(main.getByText('No run has ended in this time')).toBeVisible()
  })
})

test('a developer gets to the rules, and not to the numbers', async ({ page }) => {
  test.setTimeout(120_000)
  const key = `G${Date.now().toString(36).toUpperCase().slice(-8)}`
  const main = page.locator('main')
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  for (const [path, data] of [
    ['/projects', { name: `Rules ${key}`, key }],
    [`/projects/${key}/members`, { email: 'developer@adlc.local', role: 'developer' }],
  ] as const) {
    const response = await page.request.post(`/api/v1${path}`, { data, headers })
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true)
  }

  await page.context().clearCookies()
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Devi Developer' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  for (const path of ['quality', 'quality/scorecards', 'quality/benchmarks']) {
    await page.goto(`/projects/${key}/${path}`)
    await expect(page).toHaveURL(new RegExp(`/projects/${key}/quality/governance$`))
  }
  await expect(main.getByRole('link', { name: 'Scorecards' })).toBeHidden()
})
