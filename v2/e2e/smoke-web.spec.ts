// The smoke path on the web: a person takes a story from sign-in to done. Only what VS Code does goes over the API.
import { expect, test } from './vscodeWindow.ts'

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

test('a story goes from sign-in through an approved run to done', async ({ page, openWindow }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(180_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `W${id}`
  const plan = `Add the passkey button (${id})`
  const main = page.locator('main')

  await test.step('sign in', async () => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  })

  await test.step('create a project', async () => {
    await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Projects' }).click()
    await page.getByRole('button', { name: 'New project' }).click()
    const dialog = page.getByRole('dialog', { name: 'New project' })
    await dialog.getByLabel('Name').fill(`Smoke ${id}`)
    await dialog.getByLabel('Key').fill(key)
    await dialog.getByRole('button', { name: 'Create project' }).click()
    await expect(page).toHaveURL(`/projects/${key}`)
  })

  await test.step('create a story and pick it up', async () => {
    await page.getByRole('button', { name: 'New story' }).click()
    const dialog = page.getByRole('dialog', { name: 'New story' })
    await dialog.getByLabel('Title').fill('Sign in with a passkey')
    await dialog.getByRole('button', { name: 'Add criterion' }).click()
    await dialog.getByRole('textbox', { name: 'Criterion 1' }).fill('Works on a phone')
    await dialog.getByRole('button', { name: 'Create story' }).click()
    await expect(dialog).toBeHidden()
    await main.getByRole('link', { name: 'Sign in with a passkey' }).click()
    await expect(page).toHaveURL(`/projects/${key}/stories/1`)
    await page.getByRole('button', { name: 'Mark ready' }).click()
    await page.getByRole('button', { name: 'Pick up' }).click()
    await expect(page.getByRole('button', { name: 'Send for review' })).toBeVisible()
  })

  const vscode = await openWindow(page.request, key)
  const runId = await test.step('start a run in VS Code, and hand in a plan', async () => {
    const runId = await vscode.start(1)
    await vscode.submit(runId, await vscode.step(runId), { plan })
    return runId
  })

  await test.step('approve the plan', async () => {
    await page.getByRole('navigation', { name: 'Project', exact: true }).getByRole('link', { name: 'Workflow' }).click()
    await main.getByRole('region', { name: 'Runs', exact: true }).getByRole('link', { name: 'Quick fix' }).click()
    await expect(page).toHaveURL(`/projects/${key}/workflow/runs/${runId}`)
    await expect(main.getByRole('link', { name: `${key}-1 Sign in with a passkey` })).toBeVisible()
    // Both are on the page a second time, in the events and the steps.
    const card = main.getByRole('region', { name: 'Plan to approve' })
    await expect(card.getByText('Approve the plan for "Implement"?')).toBeVisible()
    await expect(card.getByText(plan)).toBeVisible()
    await card.getByRole('button', { name: 'Approve', exact: true }).click()
    await expect(main.getByText('Approved by Asha Admin')).toBeVisible()
  })

  await test.step('complete the run', async () => {
    await vscode.submit(runId, await vscode.step(runId), { output: 'Added the button', changedFiles: ['login.tsx'] })
    await vscode.submit(runId, await vscode.step(runId), { output: 'No problems found' })
    // The page follows the run without a reload.
    await expect(main.getByText('completed', { exact: true }).first()).toBeVisible()
  })

  await test.step('complete the story', async () => {
    await main.getByRole('link', { name: `${key}-1 Sign in with a passkey` }).click()
    await expect(main.getByText('finished a run: completed')).toBeVisible()
    await page.getByRole('button', { name: 'Send for review' }).click()
    await page.getByRole('button', { name: 'Mark done' }).click()
    await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible()
  })
})
