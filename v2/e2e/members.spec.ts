import { expect, test } from '@playwright/test'

test('an admin adds a member, changes their role, limits the harnesses and archives the project', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(120_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const key = `M${Date.now().toString(36).toUpperCase().slice(-8)}`

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const created = await page.request.post('/api/v1/projects', {
    data: { name: `Members ${key}`, key },
    headers: { origin: 'http://localhost:3000' },
  })
  expect(created.status()).toBe(201)

  // Invite, after the form has said what is missing.
  await page.goto(`/projects/${key}/members`)
  await page.getByRole('button', { name: 'Add member' }).click()
  const dialog = page.getByRole('dialog', { name: 'Add member' })
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog.getByRole('alert')).toHaveText('Pick a person from the list.')
  await dialog.getByRole('combobox', { name: 'Person' }).fill('devi')
  await page.getByRole('option', { name: /Devi Developer/ }).click()
  await dialog.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(dialog).toBeHidden()
  const row = page.getByRole('row').filter({ hasText: 'Devi Developer' })
  const role = page.getByRole('combobox', { name: 'Role of Devi Developer' })
  await expect(role.locator('[data-slot="select-value"]')).toHaveText('developer')

  // Change the role. It is still there after a reload.
  await role.click()
  await page.getByRole('option', { name: 'lead' }).click()
  await expect(page.getByText('Devi Developer is now lead')).toBeVisible()
  await page.reload()
  await expect(role.locator('[data-slot="select-value"]')).toHaveText('lead')

  // The project keeps its last owner.
  await page.getByRole('button', { name: 'Remove Asha Admin' }).click()
  await page.getByRole('button', { name: 'Remove member' }).click()
  await expect(page.getByText('A project needs at least one owner.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Remove Asha Admin' })).toBeVisible()

  // Both changes are in the activity, and the filters find one of them.
  const tabs = page.getByRole('navigation', { name: 'Project', exact: true })
  await tabs.getByRole('link', { name: 'Activity' }).click()
  await expect(page.getByText('added Devi Developer as developer')).toBeVisible()
  await expect(page.getByText('changed the role of Devi Developer from developer to lead')).toBeVisible()
  await page.getByRole('combobox', { name: 'Action' }).click()
  await page.getByRole('option', { name: 'member added' }).click()
  await expect(page).toHaveURL(/action=member\.added/)
  await expect(page.getByText('changed the role of')).toBeHidden()
  await page.getByRole('link', { name: 'Audit log' }).click()
  await expect(page.getByRole('row').filter({ hasText: 'member added' })).toHaveCount(1)
  await page.getByRole('button', { name: 'Details of member added' }).click()
  await expect(page.getByRole('definition').filter({ hasText: 'developer' })).toBeVisible()

  // Remove.
  await tabs.getByRole('link', { name: 'Members' }).click()
  await page.getByRole('button', { name: 'Remove Devi Developer' }).click()
  await page.getByRole('button', { name: 'Remove member' }).click()
  await expect(row).toHaveCount(0)

  // Settings. The allowed coding agents moved to the other rules.
  await tabs.getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('link', { name: 'Insights, Quality, Governance' }).click()
  await page.getByRole('checkbox', { name: 'GitHub Copilot' }).click()
  await page.getByRole('button', { name: 'Save harnesses' }).click()
  await expect(page.getByText('Allowed harnesses updated')).toBeVisible()
  await page.reload()
  await expect(page.getByRole('checkbox', { name: 'GitHub Copilot' })).toBeChecked()
  await tabs.getByRole('link', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Archive project' }).click()
  const archive = page.getByRole('dialog', { name: /Archive/ })
  await expect(archive.getByRole('button', { name: 'Archive' })).toBeDisabled()
  await archive.getByLabel(`Type ${key} to confirm`).fill(key)
  await archive.getByRole('button', { name: 'Archive' }).click()
  await expect(page).toHaveURL('/projects')
  await expect(page.getByRole('link', { name: new RegExp(key) })).toHaveCount(0)
  expect((await page.request.get(`/api/v1/projects/${key}`)).status()).toBe(404)
})
