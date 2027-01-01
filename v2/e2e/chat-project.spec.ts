// A chat that becomes a project, by hand and from a proposal, and one that moves to a project that exists (#236).
import { expect, test } from '@playwright/test'

test.use({ actionTimeout: 20_000 })

test('a chat becomes a new project, or moves to one', async ({ page }) => {
  test.setTimeout(240_000)
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()

  const log = page.getByRole('log')
  const project = page.getByRole('combobox', { name: 'Project', exact: true })
  const start = async (text: string) => {
    await page.goto('/chat')
    await expect(async () => {
      await page.getByRole('button', { name: 'New chat', exact: true }).click()
      await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/, { timeout: 5_000 })
    }).toPass()
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill(text)
    await box.press('Enter')
  }

  // The assistant proposes to move.
  await start('Move this chat to DEMO')
  const card = page.getByRole('region', { name: /^Approval: Move this chat to DEMO/ })
  await expect(project).toContainText('No project')
  await card.getByRole('button', { name: 'Approve' }).click()
  await expect(log).toContainText('It worked.')
  await expect(project).toContainText('DEMO')
  await expect(page.getByRole('button', { name: 'Make a project' })).toHaveCount(0)

  // The assistant proposes a new one, and the person submits it.
  const stamp = Date.now().toString(36).toUpperCase()
  await start(`Propose the project Chat A${stamp}`)
  await expect(log).toContainText('It worked.')
  await page.getByRole('button', { name: 'Review', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Submit' }).click()
  await expect(project).toContainText(`Chat A${stamp}`)

  // By hand. The name is the title of the chat, and can be changed.
  await start(`Plan ${stamp}`)
  await expect(log).toContainText(`You said: Plan ${stamp}`)
  await page.getByRole('button', { name: 'Make a project' }).click()
  const dialog = page.getByRole('dialog')
  const name = dialog.getByRole('textbox', { name: /^Name/ })
  await expect(name).toHaveValue(`Plan ${stamp}`)
  await name.fill(`Chat B${stamp}`)
  await dialog.getByRole('textbox', { name: /^Key/ }).fill(`B${stamp}`)
  await dialog.getByRole('button', { name: 'Create project' }).click()
  await expect(project).toContainText(`Chat B${stamp}`)
  await page.reload()
  await expect(project).toContainText(`Chat B${stamp}`)
  await expect(log).toContainText(`You said: Plan ${stamp}`)
})
