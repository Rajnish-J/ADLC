import { expect, test } from '@playwright/test'

test('an org admin creates a project, finds it and opens it', async ({ page }) => {
  // Every run makes a project of its own. globalTeardown.ts deletes it.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `E${id}`
  const name = `Smoke ${id}`

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  for (const section of ['My stories', 'Recent runs', 'Projects']) {
    await expect(page.getByRole('region', { name: section })).toBeVisible()
  }
  // Temporary: data source switch. The demo project is mock data, and the choice survives a reload.
  const demo = page.getByRole('link', { name: /Demo Project/ })
  const real = page.getByRole('switch', { name: 'Real data' })
  await expect(demo).toBeHidden()
  await real.click()
  await expect(demo).toBeVisible()
  await page.reload()
  await expect(real).not.toBeChecked()
  await expect(demo).toBeVisible()
  await real.click()
  await expect(demo).toBeHidden()

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Projects' }).click()
  await page.getByRole('button', { name: 'New project' }).click()
  const dialog = page.getByRole('dialog', { name: 'New project' })
  await dialog.getByLabel('Name').fill(name)

  // A key that is taken keeps the dialog open, with what was typed.
  await dialog.getByLabel('Key').fill('demo')
  await dialog.getByRole('button', { name: 'Create project' }).click()
  await expect(dialog.getByRole('alert')).toBeVisible()
  await expect(dialog.getByLabel('Name')).toHaveValue(name)

  await dialog.getByLabel('Key').fill(key.toLowerCase())
  await dialog.getByRole('button', { name: 'Create project' }).click()
  await expect(page).toHaveURL(`/projects/${key}`)
  await expect(page.getByRole('heading', { name: `${name} (${key})`, level: 1 })).toBeVisible()

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: 'Projects' }).click()
  await page.getByRole('searchbox', { name: 'Search projects' }).fill(name)
  await expect(page.getByRole('link', { name: /Demo Project/ })).toBeHidden()
  await page.getByRole('link', { name: new RegExp(name) }).click()
  await expect(page).toHaveURL(`/projects/${key}`)

  const tabs = page.getByRole('navigation', { name: 'Project', exact: true })
  for (const [tab, path, text] of [
    ['Workflow', '/workflow', 'default'],
    ['Agents', '/agents', 'builtin'],
    ['Code', '/code', 'No repository linked'],
    ['Members', '/members', 'Asha Admin'],
    ['Memory', '/memory', 'No memories yet'],
    ['Insights', '/debug', 'Why did something fail?'],
    ['Activity', '/activity', 'created the project'],
    ['Settings', '/settings', 'Description'],
    ['Stories', '', 'No stories yet'],
  ] as const) {
    await tabs.getByRole('link', { name: tab }).click()
    await expect(page).toHaveURL(`/projects/${key}${path}`)
    await expect(tabs.getByRole('link', { name: tab })).toHaveAttribute('aria-current', 'page')
    await expect(page.locator('main').getByText(text).first()).toBeVisible()
  }

  // A project that was just created has every page of Insights.
  await tabs.getByRole('link', { name: 'Insights' }).click()
  const insights = page.getByRole('navigation', { name: 'Insights', exact: true })
  for (const name of ['Context', 'Recordings', 'Quality', 'Environments', 'Debug']) {
    await insights.getByRole('link', { name }).click()
    await expect(page).toHaveURL(`/projects/${key}/${name.toLowerCase()}`)
    await expect(insights.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    await expect(page.getByRole('heading', { name, level: 2 })).toBeVisible()
  }
})
