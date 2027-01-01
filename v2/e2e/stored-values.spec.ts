// A lead stores values for developers. None of the secret ones comes back to the browser.
import { expect, test } from '@playwright/test'

const SECRET = 'made-up-horse-battery'

test('a lead stores, imports and deletes values of variables', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(120_000)
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `V${id}`
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const made = await page.request.post('/api/v1/projects', {
    data: { name: `Environments ${id}`, key },
    headers: { origin: 'http://localhost:3000' },
  })
  expect(made.ok()).toBe(true)

  // Everything that the server sends from here on.
  const answers: Promise<string>[] = []
  page.on('response', (response) => {
    if (/\/api\/v1\/|\/projects\//.test(response.url())) answers.push(response.text().catch(() => ''))
  })
  await page.goto(`/projects/${key}/environments`)
  const part = page.getByRole('region', { name: 'Stored values', exact: true })
  const dialog = page.getByRole('dialog')
  const row = (name: string) => part.getByRole('listitem').filter({ hasText: name })

  await test.step('add one, which is a secret unless the person says otherwise', async () => {
    await part.getByRole('button', { name: 'Add value' }).click()
    await dialog.getByLabel('Name').fill('SHOP_KEY')
    await dialog.getByRole('button', { name: 'Store value' }).click()
    await expect(dialog.getByText('Give a value')).toBeVisible()
    await dialog.getByLabel('Value').fill(SECRET)
    await expect(dialog.getByRole('checkbox', { name: 'It is a secret' })).toBeChecked()
    await dialog.getByRole('button', { name: 'Store value' }).click()
    await expect(dialog).toBeHidden()
    await expect(row('SHOP_KEY')).toContainText('secret')
  })

  await test.step('import, after a preview', async () => {
    await part.getByRole('button', { name: 'Import .env text' }).click()
    await dialog
      .getByLabel('Text')
      .fill(
        `export API_URL="https://api.example.com" # why\nSHOP_KEY=${SECRET}-2\nAPI_URL=https://b.example.com\nbroken`,
      )
    await dialog.getByRole('button', { name: 'Show what it does' }).click()
    await expect(dialog.getByRole('status')).toContainText(
      '1 value is new, 1 stored value is replaced, 1 line is left out. Nothing is saved yet.',
    )
    await expect(dialog).toContainText('API_URL is there more than once')
    await expect(dialog).not.toContainText(SECRET)
    await dialog.getByRole('checkbox', { name: 'API_URL is a secret' }).click()
    await expect(dialog).toContainText('https://b.example.com')
    await expect(row('API_URL')).toHaveCount(0)
    await dialog.getByRole('button', { name: 'Store 2 values' }).click()
    await expect(dialog).toBeHidden()
    await expect(row('API_URL')).toContainText('https://b.example.com')
  })

  await test.step('change and delete', async () => {
    await part.getByRole('button', { name: 'Change SHOP_KEY' }).click()
    await expect(dialog.getByLabel('New value')).toHaveValue('')
    await dialog.getByRole('checkbox', { name: 'It is a secret' }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog.getByText('A stored secret is never shown')).toBeVisible()
    await dialog.getByRole('button', { name: 'Cancel' }).click()
    await part.getByRole('button', { name: 'Delete API_URL' }).click()
    await dialog.getByRole('button', { name: 'Delete value' }).click()
    await expect(row('API_URL')).toHaveCount(0)
  })

  await page.reload()
  await expect(row('SHOP_KEY')).toBeVisible()
  const sent = (await Promise.all(answers)).join('\n')
  expect(sent).toContain('SHOP_KEY')
  expect(sent).not.toContain(SECRET)

  await page.goto(`/projects/${key}/activity`)
  await expect(page.getByRole('main')).toContainText('imported stored values: API_URL, SHOP_KEY')
  await expect(page.locator('body')).not.toContainText(SECRET)
})
