// A run waits because its computer is not ready, somebody fixes it, and the same run goes on. The web app shows all of it.
import { randomUUID } from 'node:crypto'
import { linkRepository } from './linkedRepository.ts'
import { expect, test } from './vscodeWindow.ts'

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

const DESCRIPTION = `version: 1
tools:
  node: '>=22'
variables:
  SHOP_KEY: { help: The key of the payment provider }
services:
  api:
    command: npm start
    port: 4100
`

test('a run waits for its environment, and goes on after the fix', async ({ page, browser, openWindow }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(180_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `E${id}`
  const main = page.locator('main')
  const part = (name: string) => main.getByRole('region', { name, exact: true })

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const post = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1${path}`, { data, headers: { origin: 'http://localhost:3000' } })
    expect(response.ok(), `${path}: ${await response.text()}`).toBe(true)
  }
  await post('/projects', { name: `Environments ${id}`, key })
  await post(`/projects/${key}/stories`, { title: 'Pay with a card' })

  await test.step('a new project says how to begin', async () => {
    await page.goto(`/projects/${key}/environments`)
    await expect(part('What the project needs')).toContainText('The project has no repository yet.')
    await expect(part('My computers')).toContainText('Check this computer in VS Code')
    await expect(part('CI and deployments')).toContainText('Link a repository')
  })

  let unlink = await linkRepository(key, { 'package.json': '{"engines":{"node":">=22"},"scripts":{"dev":"vite"}}' })
  try {
    await test.step('a project without a description gets a proposal', async () => {
      await page.reload()
      await expect(part('What the project needs')).toContainText('ADLC: Propose Environment')
      await expect(part('What the project needs').getByLabel('Proposal')).toContainText('version: 1')
    })
    await unlink()
    unlink = await linkRepository(key, { '.adlc/environment.yaml': DESCRIPTION })

    await test.step('runs are told to wait for a check', async () => {
      await page.reload()
      await expect(part('What the project needs')).toContainText('SHOP_KEY')
      await main.getByRole('checkbox', { name: 'Check the computer before each run' }).click()
      await main.getByRole('button', { name: 'Save environment settings' }).click()
      await expect(page.getByText('Environment settings updated')).toBeVisible()
    })

    const vscode = await openWindow(page.request, key)
    const runId = await vscode.start(1)
    const waiting = part('Waiting for the environment')
    const key1 = { kind: 'variable', name: 'SHOP_KEY' } as const
    await test.step('the run waits, and says what is missing and what to do', async () => {
      await page.goto(`/projects/${key}/workflow/runs/${runId}`)
      await expect(waiting).toBeVisible()
      expect(await vscode.next(runId)).toMatchObject({ status: 'wait' })
      const missing = { ...key1, status: 'missing' as const, detail: 'Not set', fix: 'Add it to .env.' }
      await vscode.checked([missing], runId)
      await expect(waiting).toContainText('SHOP_KEY')
      await expect(waiting).toContainText('Add it to .env.')
    })

    await test.step('the page of the environments has the same, and nobody else sees the computer', async () => {
      await page.goto(`/projects/${key}/environments`)
      await expect(part('My computers')).toContainText('Laptop of the test')
      await expect(part('My computers')).toContainText('1 thing to fix')
      await post(`/projects/${key}/members`, { email: 'owner@adlc.local', role: 'owner' })
      const other = await browser.newPage()
      await other.goto('/')
      await other.getByRole('button', { name: 'Continue as Owen Owner' }).click()
      await expect(other.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
      const answer = await other.request.get(`/api/v1/projects/${key}/environment/computers`)
      expect(await answer.json()).toEqual({ computers: [], environments: [] })
      await other.close()
    })

    await test.step('after the fix the same run goes on', async () => {
      await vscode.checked([{ ...key1, status: 'ok', detail: 'Set', fix: null }], runId)
      // The page follows without a reload.
      await expect(part('My computers')).toContainText('ready')
      const environment = randomUUID()
      await vscode.servicesRun(environment, runId)
      await expect(part('Running for me')).toContainText('port 4100')
      await expect(part('Running for me').getByRole('link', { name: 'Stop shop in VS Code' })).toHaveAttribute(
        'href',
        `vscode://adlc.adlc-extension/environment?project=${key}&stop=${environment}`,
      )
      await vscode.step(runId)
      await page.goto(`/projects/${key}/workflow/runs/${runId}`)
      await expect(main.getByText('running', { exact: true }).first()).toBeVisible()
      await expect(waiting).toBeHidden()
    })
  } finally {
    await unlink()
  }
})
