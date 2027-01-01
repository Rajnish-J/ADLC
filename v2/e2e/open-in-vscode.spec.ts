// The links that open VS Code (#238), up to the address that the browser hands over. What VS Code does with it is tested
// in the extension.
import { expect, test, type Page } from '@playwright/test'
import { openLinkFor } from '../packages/contracts/src/openLinks.js'

test.use({ actionTimeout: 20_000, permissions: ['clipboard-read', 'clipboard-write'] })

/** Where the page asks the browser to go. */
async function asked(page: Page) {
  const links: string[] = []
  const browser = await page.context().newCDPSession(page)
  await browser.send('Page.enable')
  browser.on('Page.frameRequestedNavigation', ({ url }) => void links.push(url))
  return links
}

test('a story opens in VS Code, and the page says what to do when it does not', async ({ page, baseURL }) => {
  test.setTimeout(120_000)
  const links = await asked(page)
  await page.goto('/projects/DEMO/stories/1')
  await page.getByRole('button', { name: 'Continue as Devi Developer' }).click()
  const dialog = page.getByRole('dialog', { name: 'VS Code is opening' })
  // A click before the page is ready does nothing.
  await expect(async () => {
    await page.getByRole('button', { name: 'Open in VS Code' }).click({ timeout: 1_000 })
    await expect(dialog).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 60_000 })
  const link = openLinkFor(baseURL!, { project: 'DEMO', story: 1 })
  expect(links).toContain(link)
  await expect(dialog).toContainText('.vsix')

  links.length = 0
  await dialog.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(() => links).toEqual([link])
  await dialog.getByRole('button', { name: 'Copy link' }).click()
  await expect(page.getByText('Link copied')).toBeVisible()
  const copied = String(await page.evaluate('navigator.clipboard.readText()'))
  expect(copied).toBe(`${baseURL}/projects/DEMO/open?story=1`)

  // Somebody else gets it, and has to sign in first.
  await page.context().clearCookies()
  links.length = 0
  await page.goto(copied)
  await page.getByRole('button', { name: 'Continue as Owen Owner' }).click()
  await expect(page.getByRole('main')).toContainText('Open DEMO-1')
  await expect(async () => {
    await page.getByRole('button', { name: 'Open VS Code', exact: true }).click({ timeout: 1_000 })
    expect(links).toContain(link)
  }).toPass({ timeout: 60_000 })

  await page.goto('/projects/DEMO')
  await expect(page.getByRole('button', { name: 'Open in VS Code' })).toBeVisible()
  for (const nothing of ['?story=999999', '?story=x', '?run=1']) {
    await page.goto(`/projects/DEMO/open${nothing}`)
    await expect(page.getByRole('button', { name: 'Open VS Code', exact: true })).toHaveCount(0)
  }
})
