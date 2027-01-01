// Where memory comes from, and the preview of what an assistant is told (#224).
import { expect, test } from '@playwright/test'

test.use({ actionTimeout: 20_000 })

test('the preview follows what a person remembers, also on a phone', async ({ page }) => {
  test.setTimeout(180_000)
  const fact = `I like coffee ${Date.now().toString(36)}`
  const headers = { origin: 'http://localhost:3000' }
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Devi Developer' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const made = await page.request.post('/api/v1/me/memory', { headers, data: { text: fact, pinned: true } })
  expect(made.status()).toBe(201)
  const { id } = (await made.json()) as { id: string }
  try {
    await page.setViewportSize({ width: 360, height: 740 })
    await page.goto('/projects/DEMO/memory')
    const views = page.getByRole('navigation', { name: 'Whose memory' })
    await views.getByRole('link', { name: 'Insights' }).click()
    await expect(page.getByRole('heading', { name: 'What there is' })).toBeVisible()
    const text = page.getByLabel('The memory as the assistant reads it')
    await expect(text).toContainText(fact)
    await expect(page.getByRole('main').getByRole('listitem').filter({ hasText: fact })).toContainText(
      'given to every chat it is for',
    )
    expect(await page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')).toBe(true)

    await page
      .getByRole('navigation', { name: 'Which items' })
      .getByRole('link', { name: /^Never used/ })
      .click()
    await expect(page).toHaveURL(/show=unused/)
    await expect(page.getByRole('main').getByRole('listitem').filter({ hasText: fact })).toHaveCount(0)
    await page.getByRole('combobox', { name: 'Assistant' }).click()
    await page.getByRole('option', { name: 'Memory', exact: true }).click()
    await expect(page).toHaveURL(/assistant=memory/)
    await expect(page.getByText('Memory can also search the rest')).toBeVisible()
  } finally {
    await page.request.delete(`/api/v1/me/memory/${id}`, { headers })
  }
  await page.reload()
  await expect(page.getByText(fact)).toHaveCount(0)
})
