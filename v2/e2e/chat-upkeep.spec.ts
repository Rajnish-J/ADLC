// Pinning, rating and deleting a chat (#217).
import { expect, test } from '@playwright/test'

test.use({ actionTimeout: 20_000 })

test('a chat is pinned, its answer rated, and it is deleted for good', async ({ page, context }) => {
  test.setTimeout(150_000)
  const title = `Upkeep ${Date.now().toString(36)}`
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()

  const say = async (text: string) => {
    await page.goto('/chat')
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill(text)
    await box.press('Enter')
    await expect(page.getByRole('log')).toContainText(`You said: ${text}`)
  }
  await say(title)
  const address = page.url()

  // A thumbs-down with a note stays after a reload, and can be taken back.
  const log = page.getByRole('log')
  const down = log.getByRole('button', { name: 'Bad answer' })
  await down.click()
  await log.getByRole('textbox', { name: 'What should be better?' }).fill('Answer shorter')
  await log.getByRole('button', { name: 'Save note' }).click()
  await expect(log.getByRole('button', { name: 'Note: Answer shorter' })).toBeVisible()
  await page.reload()
  await expect(down).toHaveAttribute('aria-pressed', 'true')
  await expect(log.getByRole('button', { name: 'Note: Answer shorter' })).toBeVisible()
  await down.click()
  await expect(down).toHaveAttribute('aria-pressed', 'false')
  await expect(log.getByRole('button', { name: /^Note/ })).toHaveCount(0)

  // Pinned, it stays above a chat that is newer.
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: title })
  const choose = async (name: string) => {
    await row.getByRole('button').click()
    await page.getByRole('menuitem', { name, exact: true }).click()
  }
  await choose('Pin')
  await expect(row.getByRole('img', { name: 'Pinned' })).toBeVisible()
  await say(`Newer than ${title.slice(-5)}`)
  await page.goto('/chat')
  const newer = page
    .getByRole('main')
    .getByRole('listitem')
    .filter({ hasText: `Newer than ${title.slice(-5)}` })
  await expect(newer).toBeVisible()
  expect((await row.boundingBox())!.y).toBeLessThan((await newer.boundingBox())!.y)

  // Another tab has it open while it is deleted.
  const tab = await context.newPage()
  await tab.goto(address)
  await expect(tab.getByRole('log')).toContainText(`You said: ${title}`)
  await choose('Delete')
  await page.getByRole('button', { name: 'Delete chat' }).click()
  await expect(row).toHaveCount(0)
  await tab.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
  await expect(tab.getByText('This chat is gone')).toBeVisible()
  expect((await page.goto(address))?.status()).toBe(404)
})
