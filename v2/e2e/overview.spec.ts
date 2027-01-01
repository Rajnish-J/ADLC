// The table of projects, the status page, and the hand cursor.
import { expect, test, type Page } from '@playwright/test'

test.use({ actionTimeout: 20_000 })

async function signIn(page: Page, name: string) {
  await page.goto('/')
  await page.getByRole('button', { name: `Continue as ${name}` }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
}

test('projects as a table, by keyboard and on a phone, remembered after a reload', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(120_000)
  await signIn(page, 'Asha Admin')
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const headers = { origin: 'http://localhost:3000' }
  for (const [letter, description] of [
    ['A', 'The first'],
    ['B', 'The second'],
  ]) {
    const data = { name: `Look ${letter}${id}`, key: `${letter}${id}`, description }
    expect((await page.request.post('/api/v1/projects', { data, headers })).ok()).toBe(true)
  }
  await page.goto('/projects')
  const search = page.getByRole('searchbox', { name: 'Search projects' })
  await search.fill(id)
  const switcher = page.getByRole('group', { name: 'Show as' })
  await switcher.getByRole('button', { name: 'Table' }).focus()
  await page.keyboard.press('Enter')
  const rows = page.getByRole('table').getByRole('rowheader')
  await expect(rows).toHaveText([`Look A${id}`, `Look B${id}`])

  const byName = page.getByRole('columnheader', { name: 'Name' })
  await expect(byName).toHaveAttribute('aria-sort', 'ascending')
  await byName.getByRole('button').focus()
  await page.keyboard.press('Enter')
  await expect(byName).toHaveAttribute('aria-sort', 'descending')
  await expect(rows).toHaveText([`Look B${id}`, `Look A${id}`])

  await page.getByRole('button', { name: 'Columns' }).focus()
  await page.keyboard.press('Enter')
  await page.getByRole('menuitemcheckbox', { name: 'Description' }).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('columnheader', { name: 'Description' })).toHaveCount(0)

  await page.reload()
  await search.fill(id)
  await expect(rows).toHaveText([`Look B${id}`, `Look A${id}`])
  await expect(page.getByRole('columnheader', { name: 'Description' })).toHaveCount(0)

  await page.setViewportSize({ width: 375, height: 750 })
  expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)
  await rows.first().getByRole('link').click()
  await expect(page).toHaveURL(`/projects/B${id}`)
})

test('an admin sees the status of the platform, and others do not', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'Asha Admin')
  await page.goto('/settings/tokens')
  await page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Status' }).click()
  const main = page.getByRole('main')
  const part = (name: string) => main.getByRole('listitem').filter({ hasText: name }).first()
  await expect(part('Database')).toContainText('works')
  await expect(part('Orchestrator')).toContainText('works')
  await expect(part('Embeddings')).toContainText('AI_EMBEDDING_MODEL')
  await expect(main).toContainText('Messages to an assistant')
  // The address and the key of the AI provider of this test.
  await expect(page.locator('body')).not.toContainText('127.0.0.1')

  await page.context().clearCookies()
  await signIn(page, 'Devi Developer')
  await page.goto('/settings/status')
  await expect(main).toContainText('Only for org admins')
  await expect(page.getByRole('navigation', { name: 'Settings' }).getByRole('link', { name: 'Status' })).toHaveCount(0)
  expect((await page.request.get('/api/v1/platform/status')).status()).toBe(403)
})

test('the hand is on what can be clicked, and not on what is switched off', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'Asha Admin')
  await page.goto('/projects')
  await expect(page.getByRole('button', { name: 'New project' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'New project' })).toHaveCSS('cursor', 'pointer')
  await expect(page.getByRole('switch', { name: 'Real data' })).toHaveCSS('cursor', 'pointer')
  await expect(page.getByRole('searchbox', { name: 'Search projects' })).toHaveCSS('cursor', 'text')
  await expect(page.getByRole('heading', { level: 1 })).toHaveCSS('cursor', 'auto')
  await page.getByRole('button', { name: /Account menu/ }).click()
  await expect(page.getByRole('menuitem').first()).toHaveCSS('cursor', 'pointer')
  await page.keyboard.press('Escape')
  const button = page.getByRole('button', { name: 'New project' })
  await button.evaluate((element) => element.setAttribute('disabled', ''))
  await expect(button).toHaveCSS('cursor', 'default')
})
