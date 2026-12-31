import { expect, test } from '@playwright/test'

test('an admin turns an agent off and on, creates an agent and a skill, and curates the memory', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(180_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const key = `C${Date.now().toString(36).toUpperCase().slice(-8)}`

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const created = await page.request.post('/api/v1/projects', {
    data: { name: `Catalog ${key}`, key },
    headers: { origin: 'http://localhost:3000' },
  })
  expect(created.status()).toBe(201)

  // Turn an agent off and on. Both are still so after a reload.
  await page.goto(`/projects/${key}/agents`)
  const planner = page.getByRole('switch', { name: 'Use Planner' })
  await expect(planner).toBeChecked()
  await planner.click()
  await expect(page.getByText('Planner is off. Workflows that use it will not start.')).toBeVisible()
  await page.reload()
  await expect(planner).not.toBeChecked()
  await page.getByRole('combobox', { name: 'State' }).click()
  await page.getByRole('option', { name: 'off', exact: true }).click()
  await expect(page).toHaveURL(/state=off/)
  await expect(page.getByRole('main').getByRole('switch')).toHaveCount(1)
  await planner.click()
  await expect(page.getByText('Planner is on')).toBeVisible()
  await expect(page.getByText('No agent matches')).toBeVisible()
  await page.getByRole('button', { name: 'Clear filters' }).click()
  await expect(planner).toBeChecked()

  // Create an agent, after the form has said what is missing.
  await page.getByRole('button', { name: 'New agent' }).click()
  const agentForm = page.getByRole('dialog', { name: 'New agent' })
  await agentForm.getByRole('textbox', { name: 'Name' }).fill('API checker')
  await expect(agentForm.getByRole('textbox', { name: 'Slug' })).toHaveValue('api-checker')
  await agentForm.getByRole('button', { name: 'Create agent' }).click()
  await expect(agentForm.getByRole('alert')).toHaveCount(2)
  await agentForm.getByRole('textbox', { name: 'Stage' }).fill('review')
  await agentForm.getByRole('textbox', { name: 'Instructions' }).fill('Check every route.')
  await agentForm.getByRole('button', { name: 'Create agent' }).click()
  await expect(agentForm).toBeHidden()

  // Its page, and an edit.
  await page.getByRole('link', { name: 'API checker' }).click()
  await expect(page.getByText('Check every route.')).toBeVisible()
  await page.getByRole('button', { name: 'Edit' }).click()
  const edit = page.getByRole('dialog', { name: 'Edit API checker' })
  await edit.getByRole('textbox', { name: 'Tools' }).fill('read_files')
  await edit.getByRole('button', { name: 'Save' }).click()
  await expect(edit).toBeHidden()
  await expect(page.getByRole('definition').filter({ hasText: 'read_files' })).toBeVisible()

  // What ships with the platform cannot be edited.
  await page.getByRole('link', { name: 'All agents' }).click()
  await page.getByRole('link', { name: 'Planner' }).click()
  await expect(page.getByText('It ships with the platform, so it cannot be edited.')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Edit' })).toHaveCount(0)

  // A skill.
  await page.goto(`/projects/${key}/skills`)
  await expect(page.getByText('No skills yet')).toBeVisible()
  await page.getByRole('button', { name: 'New skill' }).click()
  const skillForm = page.getByRole('dialog', { name: 'New skill' })
  await skillForm.getByRole('textbox', { name: 'Name' }).fill('Use Zod')
  await skillForm.getByRole('textbox', { name: 'Instructions' }).fill('Parse every input.')
  await skillForm.getByRole('button', { name: 'Create skill' }).click()
  await expect(page.getByRole('link', { name: 'Use Zod' })).toBeVisible()

  // Create a memory item.
  const tabs = page.getByRole('navigation', { name: 'Project', exact: true })
  await tabs.getByRole('link', { name: 'Memory' }).click()
  await expect(page.getByText('No memories yet')).toBeVisible()
  await page.getByRole('button', { name: 'New memory' }).click()
  const memoryForm = page.getByRole('dialog', { name: 'New memory' })
  await memoryForm.getByRole('button', { name: 'Create memory' }).click()
  await expect(memoryForm.getByRole('alert')).toHaveText('Give it a title of up to 200 characters.')
  await memoryForm.getByRole('textbox', { name: 'Title' }).fill('Amounts are integers')
  await memoryForm.getByRole('textbox', { name: 'Content' }).fill('Money is stored in cents.')
  await memoryForm.getByRole('textbox', { name: 'Tags' }).fill('billing')
  await memoryForm.getByRole('button', { name: 'Create memory' }).click()
  await expect(memoryForm).toBeHidden()

  // Search finds it by its content.
  const item = page.getByRole('listitem').filter({ hasText: 'Amounts are integers' })
  await page.getByRole('searchbox', { name: 'Search' }).fill('cents')
  await page.getByRole('button', { name: 'Search', exact: true }).click()
  await expect(page).toHaveURL(/q=cents/)
  await expect(page.getByText(/^1 result/)).toBeVisible()
  await expect(item).toBeVisible()

  // Open it, pin it and archive it.
  await item.getByText('Amounts are integers').click()
  await expect(item.getByText('Money is stored in cents.')).toBeVisible()
  await item.getByRole('button', { name: 'Pin', exact: true }).click()
  await expect(item.getByRole('button', { name: 'Unpin' })).toBeVisible()
  await item.getByRole('button', { name: 'Archive' }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Archive memory' }).click()
  await expect(page.getByText('No memory matches')).toBeVisible()
  await page.goto(`/projects/${key}/memory?status=archived`)
  await expect(item.getByText('archived')).toBeVisible()
})
