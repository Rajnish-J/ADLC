import { expect, test, type Page } from '@playwright/test'

const API = '/api/v1'
const headers = { origin: 'http://localhost:3000' }

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

async function send<T>(page: Page, method: 'POST' | 'PUT', path: string, data: object): Promise<T> {
  const response = await page.request.fetch(API + path, { method, data, headers })
  const text = await response.text()
  expect(response.ok(), `${method} ${path}: ${text}`).toBe(true)
  // Some answers have no body.
  return (text === '' ? undefined : JSON.parse(text)) as T
}

test('a workflow is built on the canvas, and its runs are approved and rejected', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(150_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `R${id}`
  const clientId = `e2e-window-${id}`

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  await send(page, 'POST', '/projects', { name: `Runs ${key}`, key })

  // Add a step between the trigger and the end, and configure it.
  await page.goto(`/projects/${key}/workflow`)
  await page.getByRole('link', { name: 'New workflow' }).click()
  await expect(page).toHaveURL(`/projects/${key}/workflow/new`)
  const canvas = page.getByRole('region', { name: 'Canvas' })
  const settings = page.getByRole('region', { name: 'Settings', exact: true })
  const step = (name: string) => canvas.getByRole('group', { name: new RegExp(`^${name}, `) })
  await settings.getByLabel('Name').fill('Ask first')
  await step('Start').click()
  await page.getByRole('button', { name: 'Add Approval' }).click()
  await settings.getByLabel('Label').fill('Approve plan')
  await settings.getByLabel('Question').fill('Is the plan complete?')
  await expect(canvas.locator('.react-flow__edge')).toHaveCount(2)

  // Connect by dragging, and take that back.
  await canvas.getByRole('button', { name: 'Fit View' }).click()
  await expect(step('Done')).toBeInViewport({ ratio: 1 })
  const from = (await step('Start').locator('.react-flow__handle.source').boundingBox())!
  const to = (await step('Done').boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(to.x + to.width / 2, to.y + to.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect(canvas.locator('.react-flow__edge')).toHaveCount(3)
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(canvas.locator('.react-flow__edge')).toHaveCount(2)
  await expect(page.getByText('No problems found')).toBeVisible()

  // Unsaved work is not lost by a click on a link.
  await page.getByRole('navigation', { name: 'Project', exact: true }).getByRole('link', { name: 'Members' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Keep editing' }).click()
  await page.getByRole('button', { name: 'Create workflow' }).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${key}/workflow/[^/]+/edit$`))
  const workflowId = page.url().split('/').at(-2)!
  await page.getByRole('button', { name: 'Close' }).click()
  await expect(page.getByRole('heading', { name: 'Ask first' })).toBeVisible()

  // A window of the VS Code extension takes the runs. Here the test plays that window.
  await send(page, 'PUT', `/harness-windows/${clientId}`, { harnesses: ['claude-code'] })
  const start = async (prompt: string) => {
    const run = await send<{ id: string }>(page, 'POST', `/projects/${key}/runs`, {
      workflowId,
      harness: 'claude-code',
      prompt,
    })
    await send(page, 'POST', `/projects/${key}/runs/${run.id}/claim`, { clientId })
  }
  const main = page.locator('main')

  await start('Approve this one')
  await page.goto(`/projects/${key}/workflow`)
  await page.getByRole('link', { name: /Approve this one/ }).click()
  await expect(main.getByText('Is the plan complete?').first()).toBeVisible()
  await page.getByRole('button', { name: 'Approve', exact: true }).click()
  // The page follows the run without a reload.
  await expect(main.getByText('completed', { exact: true }).first()).toBeVisible()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeHidden()

  await start('Reject this one')
  await page.goto(`/projects/${key}/workflow`)
  await page.getByRole('link', { name: /Reject this one/ }).click()
  await page.getByRole('button', { name: 'Reject', exact: true }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /Reject/ })
    .click()
  await expect(page.getByRole('button', { name: 'Approve', exact: true })).toBeHidden()
  await expect(main.getByText('Rejected by Asha Admin')).toBeVisible()
  await expect(main.getByText('failed', { exact: true }).first()).toBeVisible()
})
