import { expect, test, type Page } from '@playwright/test'
import { FAKE_AI_PORT } from './fakeAiSettings.ts'

const headers = { origin: 'http://localhost:3000' }
test.use({ actionTimeout: 20_000 })

async function signIn(page: Page, name: string) {
  await page.goto('/')
  await page.getByRole('button', { name: `Continue as ${name}` }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
}

test('an admin adds a provider, and a chat uses its model', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(150_000)
  const name = `Second ${Date.now().toString(36).slice(-6)}`
  await signIn(page, 'Asha Admin')
  await page.goto('/settings/tokens')
  await page.getByRole('link', { name: 'AI providers' }).click()
  await expect(page).toHaveURL('/settings/providers')

  await page.getByRole('button', { name: 'Add provider' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('combobox', { name: 'Provider' }).click()
  await page.getByRole('option', { name: 'OpenAI-compatible' }).click()
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Address').fill(`http://127.0.0.1:${FAKE_AI_PORT}/v1`)
  await dialog.getByRole('button', { name: 'Add provider' }).click()
  await expect(dialog.getByText('Paste the whole key.')).toBeVisible()
  await dialog.getByLabel('Key').fill('made-up-browser-key')
  await dialog.getByRole('button', { name: 'Add provider' }).click()
  await expect(dialog).toBeHidden()
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: name })
  try {
    await expect(row).toContainText('Nobody has tested the key yet.')
    await row.getByRole('button', { name: 'Test' }).click()
    await expect(row).toContainText('it works and lists 2 models')
    await expect(page.locator('body')).not.toContainText('made-up-browser-key')

    // Without a restart, and with the keyboard alone.
    await page.goto('/chat')
    await page.getByRole('button', { name: 'New chat', exact: true }).click()
    const picker = page.getByRole('combobox', { name: 'Model', exact: true })
    await expect(picker).toContainText('Default (fake-chat)')
    await picker.focus()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('combobox', { name: 'Search models' })).toBeFocused()
    // A key of the demo data does not work, so its models only say why.
    await page.keyboard.type('demo opus')
    const refused = page.getByRole('option', { name: /Claude Opus/ })
    await expect(refused).toHaveAttribute('aria-disabled', 'true')
    await expect(refused).toContainText('made up')
    await page.keyboard.press('ControlOrMeta+a')
    await page.keyboard.type(`${name} other`)
    await expect(page.getByRole('option')).toHaveCount(1)
    const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
    await page.keyboard.press('ArrowDown')
    await page.keyboard.press('Enter')
    expect((await saved).status()).toBe(200)
    await expect(picker).toContainText('fake-other')

    const box = page.getByRole('textbox', { name: 'Message' })
    await box.fill('Hello')
    await box.press('Enter')
    await expect(page.getByRole('log')).toContainText('You said: Hello')

    // The chat says that its model is gone, and offers the default one.
    const { providers } = (await (await page.request.get('/api/v1/ai/providers')).json()) as {
      providers: { id: string; name: string }[]
    }
    const { id } = providers.find((provider) => provider.name === name)!
    expect((await page.request.delete(`/api/v1/ai/providers/${id}`, { headers })).status()).toBe(204)
    await page.reload()
    await expect(page.getByText('The model of this chat, fake-other, is no longer available.')).toBeVisible()
    await page.getByRole('button', { name: 'Use the default model' }).click()
    await expect(picker).toContainText('Default (fake-chat)')
    await expect(page.getByRole('button', { name: 'Use the default model' })).toBeHidden()
  } finally {
    const { providers } = (await (await page.request.get('/api/v1/ai/providers')).json()) as {
      providers: { id: string; name: string }[]
    }
    for (const { id } of providers.filter((provider) => provider.name === name)) {
      await page.request.delete(`/api/v1/ai/providers/${id}`, { headers })
    }
  }
})

test('the model picker fits on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 700 })
  await signIn(page, 'Devi Developer')
  await page.goto('/chat')
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  await page.getByRole('combobox', { name: 'Model', exact: true }).click()
  const popup = page.getByRole('dialog', { name: 'Models' })
  await expect(popup.getByRole('option').first()).toBeVisible()
  const { x, width } = (await popup.boundingBox())!
  expect(x).toBeGreaterThanOrEqual(0)
  expect(x + width).toBeLessThanOrEqual(360)
})

test('people who are not admins do not see the providers', async ({ page }) => {
  await signIn(page, 'Devi Developer')
  await page.goto('/settings/tokens')
  const tabs = page.getByRole('navigation', { name: 'Settings', exact: true })
  await expect(tabs.getByRole('link', { name: 'Appearance' })).toBeVisible()
  await expect(page.getByRole('link', { name: 'AI providers' })).toHaveCount(0)
  await page.goto('/settings/providers')
  await expect(page.getByText('Only for org admins')).toBeVisible()
  expect((await page.request.get('/api/v1/ai/providers')).status()).toBe(403)
})
