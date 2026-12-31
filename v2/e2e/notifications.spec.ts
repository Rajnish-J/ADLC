// A person is told in the app when an access token is created for them (#135).
import { expect, test } from '@playwright/test'

test.use({ actionTimeout: 20_000 })

test('a new access token shows up under the bell, and is marked seen', async ({ page }) => {
  test.setTimeout(90_000)
  const name = `Notified ${Date.now().toString(36)}`

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()

  await page.goto('/settings/tokens')
  await page.getByLabel('Name').fill(name)
  await page.getByRole('button', { name: 'Create token' }).click()
  await expect(page.getByText(name).first()).toBeVisible()

  // The bell loads again on the next page.
  await page.goto('/')
  const bell = page.getByRole('button', { name: /^Notifications, \d+ new$/ })
  await bell.click()
  const list = page.getByRole('region', { name: 'Notifications' })
  const item = list.getByRole('link', { name: new RegExp(`access token “${name}”`) })
  await expect(item).toBeVisible()
  await expect(item).toHaveAttribute('href', '/settings/tokens')

  // Closing the list marks them seen.
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible()
})
