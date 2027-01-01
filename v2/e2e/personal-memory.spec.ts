// What an assistant remembers for a person: shown in the chat, undone there, and changed on the memory page (#223).
import { expect, test } from '@playwright/test'

test.use({ actionTimeout: 20_000 })

test('something is remembered, undone, changed and forgotten, and nobody else sees it', async ({ page, browser }) => {
  test.setTimeout(180_000)
  const fact = `I like tea ${Date.now().toString(36)}`
  const signIn = async (on: typeof page, name: string) => {
    await on.goto('/')
    await on.getByRole('button', { name: `Continue as ${name}` }).click()
    await expect(on.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  }
  await signIn(page, 'Asha Admin')
  await page.goto('/chat')
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const box = page.getByRole('textbox', { name: 'Message' })
  const log = page.getByRole('log')
  const say = async (text: string) => {
    await box.fill(text)
    await box.press('Enter')
  }
  await say(`Remember that ${fact} one`)
  await expect(log.getByText('for all your chats')).toBeVisible()
  await expect(log).toContainText('It worked.')
  await log.getByRole('button', { name: 'Undo' }).click()
  await expect(log.getByText('no longer remembered')).toBeVisible()
  await page.reload()
  await expect(log.getByText('no longer remembered')).toBeVisible()
  await say(`Remember that ${fact} two`)
  await expect(log.getByRole('button', { name: 'Undo' })).toBeVisible()

  // The page lists the second one only. The first was undone.
  await page.goto('/projects/DEMO/memory')
  await page.getByRole('navigation', { name: 'Whose memory' }).getByRole('link', { name: 'Yours' }).click()
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: fact })
  await expect(row).toHaveCount(1)
  await expect(row).toContainText(`${fact} two`)
  await row.getByRole('button', { name: 'Edit' }).click()
  await page.getByRole('textbox', { name: 'What to remember' }).fill(`${fact} three`)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await expect(row).toContainText(`${fact} three`)

  const other = await browser.newPage()
  await signIn(other, 'Owen Owner')
  await other.goto('/projects/DEMO/memory?view=mine')
  await expect(other.getByRole('button', { name: 'Add something' })).toBeVisible()
  await expect(other.getByText(fact)).toHaveCount(0)
  await other.close()

  await row.getByRole('button', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Forget it' }).click()
  await expect(row).toHaveCount(0)
})
