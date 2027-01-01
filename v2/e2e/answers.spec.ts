// What an answer shows, and what it cannot do to the page (#216).
import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'

test.use({ actionTimeout: 20_000, permissions: ['clipboard-read', 'clipboard-write'] })

test('an answer is read as Markdown, can do no harm, and can be taken along', async ({ page }) => {
  test.setTimeout(120_000)
  const problems: string[] = []
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) problems.push(message.text())
  })
  page.on('pageerror', (error) => problems.push(error.message))
  page.on('request', (request) => {
    const { protocol, hostname } = new URL(request.url())
    if (protocol.startsWith('http') && hostname !== 'localhost') problems.push(request.url())
  })
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  await page.goto('/chat')
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const box = page.getByRole('textbox', { name: 'Message' })
  await box.fill('Show me Markdown')
  await box.press('Enter')

  const log = page.getByRole('log')
  await expect(log.getByRole('heading', { name: 'A heading' })).toBeVisible()
  await expect(log.getByRole('cell', { name: 'Stories' })).toBeVisible()
  await expect(log.locator('.hljs-keyword')).toHaveText('const')
  await expect(log).toContainText('<script>window.hacked = true</script>')
  await expect(log.getByRole('link')).toHaveCount(2)
  await expect(log.getByRole('link', { name: 'good' })).toHaveAttribute('href', 'https://example.com/docs')
  await expect(log.getByRole('link', { name: 'Image: secret' })).toBeVisible()
  await expect(log.locator('img')).toHaveCount(0)
  await log.getByText('bad', { exact: true }).click()
  expect(await page.evaluate(() => 'hacked' in globalThis)).toBe(false)

  await expect(log).toContainText('fake-chat, 1,200 tokens in, 34 out')
  await log.getByRole('button', { name: 'Copy code' }).click()
  expect(await page.evaluate('navigator.clipboard.readText()')).toBe("const greeting: string = 'Hello'")
  await log.getByRole('button', { name: 'Copy answer' }).click()
  expect(await page.evaluate('navigator.clipboard.readText()')).toContain('| Stories | 3 |')

  // All of it is still there after a reload.
  await page.reload()
  await expect(log).toContainText('fake-chat, 1,200 tokens in, 34 out')
  await page.getByRole('button', { name: 'Export' }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('menuitem', { name: 'Download as Markdown' }).click()
  const file = await download
  expect(file.suggestedFilename()).toBe('show-me-markdown.md')
  const text = await readFile(await file.path(), 'utf8')
  expect(text).toContain('# Show me Markdown')
  expect(text).toContain('| Stories | 3 |')
  expect(text).not.toContain('Never')
  expect(problems).toEqual([])
})
