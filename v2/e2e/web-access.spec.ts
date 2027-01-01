// Web access of the assistants (#222). Nothing here reaches the internet: the page that a chat reads does not exist.
import { expect, test, type Page } from '@playwright/test'

const headers = { origin: 'http://localhost:3000' }
test.use({ actionTimeout: 20_000 })

async function signIn(page: Page, name: string) {
  await page.goto('/')
  await page.getByRole('button', { name: `Continue as ${name}` }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
}

test('an admin sets up web access, and chats get the tools only while it is on', async ({ page }) => {
  test.setTimeout(180_000)
  await signIn(page, 'Asha Admin')
  const change = async (data: object) =>
    expect((await page.request.patch('/api/v1/web-access', { headers, data })).status()).toBe(200)
  const off = { enabled: false, allowedDomains: [], search: null }
  await change(off)
  const chat = await page.context().newPage()
  await chat.goto('/chat')
  await chat.getByRole('button', { name: 'New chat', exact: true }).click()
  const box = chat.getByRole('textbox', { name: 'Message' })
  const answers = chat.getByRole('log').getByText(/I have \d+ tools\./)
  const ask = async (nth: number) => {
    await box.fill('How many tools do you have?')
    await box.press('Enter')
    await expect(answers).toHaveCount(nth, { timeout: 30_000 })
    return Number(/\d+/.exec(await answers.nth(nth - 1).innerText())![0])
  }
  const before = await ask(1)
  try {
    await page.goto('/settings/tools')
    await page.getByRole('button', { name: 'Set up web access' }).click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Allowed domains').fill('https://example.com/docs')
    await dialog.getByRole('combobox', { name: 'Search with' }).click()
    await page.getByRole('option', { name: 'Brave Search' }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog.getByText('Leave out https:// and the path.')).toBeVisible()
    await expect(dialog.getByText('Paste the whole key.')).toBeVisible()
    await dialog.getByLabel('Allowed domains').fill('docs.invalid')
    await dialog.getByLabel('Key').fill('made-up-search-key')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect(page.locator('body')).not.toContainText('made-up-search-key')

    const toggle = page.getByRole('main').getByRole('switch', { name: 'All tools of Web' })
    await expect(toggle).not.toBeChecked()
    await toggle.click()
    await expect(toggle).toBeChecked()
    expect(await ask(2)).toBe(before + 2)
  } finally {
    await change(off)
  }
  expect(await ask(3)).toBe(before)
})

test('a page that was read is a link in the chat', async ({ page }) => {
  test.setTimeout(120_000)
  await signIn(page, 'Devi Developer')
  await page.goto('/chat')
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const box = page.getByRole('textbox', { name: 'Message' })
  await expect(box).toBeVisible()
  const call = { callId: 'c1', tool: 'fetch_url' }
  const result = { url: 'https://docs.example.com/start', title: 'Getting started', textFromPage: 'Hello' }
  const events = [
    { type: 'tool_call', label: 'Read a web page', arguments: '{"url":"https://docs.example.com/start"}', ...call },
    { type: 'tool_result', ok: true, content: JSON.stringify({ ok: true, result }), ms: 12, ...call },
    { type: 'text', text: 'It says hello.' },
    { type: 'done', reason: 'complete' },
  ]
  // What is saved would replace the made-up answer.
  await page.route('**/api/v1/chat/sessions/*', (route) => route.abort())
  await page.route('**/api/v1/chat/sessions/*/turns', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
    }),
  )
  await box.fill('Read https://docs.example.com/start')
  await box.press('Enter')
  const link = page.getByRole('log').getByRole('link', { name: 'Getting started' })
  await expect(link).toHaveAttribute('href', 'https://docs.example.com/start')
  await expect(page.getByRole('log').getByText('(docs.example.com)')).toBeVisible()
})
