// The pages with the MCP servers and the tools (#220).
import { expect, test, type Page } from '@playwright/test'

const headers = { origin: 'http://localhost:3000' }
test.use({ actionTimeout: 20_000 })

async function signIn(page: Page, name: string) {
  await page.goto('/')
  await page.getByRole('button', { name: `Continue as ${name}` }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
}

test('an admin adds, tests, changes and removes an MCP server', async ({ page }) => {
  test.setTimeout(180_000)
  const name = `Probe ${Date.now().toString(36).slice(-6)}`
  await signIn(page, 'Asha Admin')
  await page.goto('/settings/mcp')
  await page.getByRole('button', { name: 'Add server' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Name').fill(name)
  await dialog.getByLabel('Address').fill('https://ada:secret@mcp.invalid/mcp')
  await dialog.getByLabel('Token').fill('a token with spaces')
  await dialog.getByRole('button', { name: 'Add server' }).click()
  await expect(dialog.getByText('Paste the whole token. It has no spaces.')).toBeVisible()
  await dialog.getByLabel('Token').fill('made-up-browser-token')
  await dialog.getByRole('button', { name: 'Add server' }).click()
  await expect(dialog.getByRole('alert')).toContainText('without a user name')
  // A name that never leads anywhere.
  await dialog.getByLabel('Address').fill('https://mcp.invalid/mcp')
  await dialog.getByRole('button', { name: 'Add server' }).click()
  await expect(dialog).toBeHidden()
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: name })
  try {
    await expect(row.getByText('problem', { exact: true })).toBeVisible()
    await expect(row).toContainText('credentials stored (Authorization)')
    await expect(page.locator('body')).not.toContainText('made-up-browser-token')
    // What the API refuses is shown too. Private addresses are in servers.db.test.ts, because this API may use them.
    await page.getByRole('button', { name: 'Add server' }).click()
    await dialog.getByLabel('Name').fill(name)
    await dialog.getByLabel('Address').fill('https://mcp.invalid/mcp')
    await dialog.getByRole('button', { name: 'Add server' }).click()
    await expect(dialog.getByRole('alert')).toContainText('too close to the one of')
    await page.keyboard.press('Escape')
    await expect(dialog).toBeHidden()
    await row.getByRole('button', { name: `Edit ${name}` }).click()
    await dialog.getByLabel('Address').fill('https://other.invalid/mcp')
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog.getByText('Give the token or the headers again')).toBeVisible()
    await dialog.getByRole('checkbox', { name: 'Delete the stored credentials' }).click()
    await dialog.getByRole('button', { name: 'Save' }).click()
    await expect(dialog).toBeHidden()
    await expect(row).not.toContainText('credentials stored')
    await row.getByRole('switch').click()
    await expect(row.getByText('off', { exact: true })).toBeVisible()
    await row.getByRole('button', { name: `Remove ${name}` }).click()
    await page.getByRole('button', { name: 'Remove server' }).click()
    await expect(row).toHaveCount(0)
  } finally {
    const { servers } = (await (await page.request.get('/api/v1/mcp/servers')).json()) as {
      servers: { id: string; name: string }[]
    }
    for (const { id } of servers.filter((server) => server.name === name)) {
      await page.request.delete(`/api/v1/mcp/servers/${id}`, { headers })
    }
  }
})

test('the guided setup tests the token before it saves anything', async ({ page }) => {
  test.setTimeout(120_000)
  // Not the real GitHub: the answers are made up here, and nothing is saved.
  const sent: { path: string; body: unknown }[] = []
  let problem: string | null = 'GitHub refused the credentials.'
  await page.route('**/api/v1/mcp/servers**', async (route) => {
    const request = route.request()
    if (request.method() !== 'POST') return route.continue()
    sent.push({ path: new URL(request.url()).pathname, body: request.postDataJSON() })
    const tool = { name: 'mcp__github__get_me', tool: 'get_me', label: 'Get me', description: 'Who you are.' }
    const tools = problem ? [] : [{ ...tool, readOnly: true, isNew: false }]
    return route.fulfill({ json: { problem, tools } })
  })
  await signIn(page, 'Asha Admin')
  await page.goto('/settings/mcp')
  await page.getByRole('button', { name: 'Connect GitHub' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('link', { name: 'Make a token at GitHub' })).toBeVisible()
  await dialog.getByRole('button', { name: 'Test' }).click()
  await expect(dialog.getByText('Paste the token.')).toBeVisible()
  await dialog.getByLabel('Token').fill('made-up-token')
  await dialog.getByRole('button', { name: 'Test' }).click()
  await expect(dialog.getByText('GitHub refused the credentials.')).toBeVisible()
  problem = null
  await dialog.getByRole('button', { name: 'Test' }).click()
  await expect(dialog.getByText('Get me', { exact: true })).toBeVisible()
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeVisible()
  // Another token has to be tested again.
  await dialog.getByLabel('Token').fill('another-token')
  await expect(dialog.getByRole('button', { name: 'Test' })).toBeVisible()
  expect(sent.map(({ path }) => path)).toEqual(['/api/v1/mcp/servers/try', '/api/v1/mcp/servers/try'])
  expect(sent[0]!.body).toMatchObject({
    url: 'https://api.githubcopilot.com/mcp/',
    credentials: { token: 'made-up-token' },
  })
})

test('a tool that is switched off is gone from a chat that is open', async ({ page }) => {
  test.setTimeout(180_000)
  await signIn(page, 'Asha Admin')
  await page.goto('/chat')
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const box = page.getByRole('textbox', { name: 'Message' })
  const answers = page.getByRole('log').getByText(/I have \d+ tools\./)
  const ask = async (nth: number) => {
    await box.fill('How many tools do you have?')
    await box.press('Enter')
    await expect(answers).toHaveCount(nth, { timeout: 30_000 })
    return Number(/\d+/.exec(await answers.nth(nth - 1).innerText())![0])
  }
  const before = await ask(1)

  const settings = await page.context().newPage()
  await settings.goto('/settings/tools')
  await settings.getByRole('searchbox', { name: 'Search tools' }).fill('propose_attachment')
  const toggle = settings.getByRole('main').getByRole('listitem').getByRole('switch')
  await expect(toggle).toHaveCount(1)
  try {
    await toggle.click()
    await expect(settings.getByText('is off').first()).toBeVisible()
    await expect(toggle).not.toBeChecked()
    expect(await ask(2)).toBe(before - 1)
  } finally {
    const data = { group: 'builtin', tool: 'propose_attachment', enabled: true }
    expect((await page.request.patch('/api/v1/tools', { headers, data })).status()).toBe(200)
  }
})

test('members can look at both pages, also on a phone, and change nothing', async ({ page }) => {
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 360, height: 700 })
  await signIn(page, 'Devi Developer')
  const isNarrow = () => page.evaluate('document.documentElement.scrollWidth <= window.innerWidth')
  await page.goto('/settings/tools')
  await expect(page.getByText('Only an admin of your organization can switch a tool on or off.')).toBeVisible()
  await expect(page.getByRole('main').getByRole('switch', { name: 'All tools of Built in' })).toBeDisabled()
  expect(await isNarrow()).toBe(true)
  await page.goto('/settings/mcp')
  await expect(page.getByRole('heading', { name: 'MCP servers', level: 1 })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Add server' })).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Connect GitHub' })).toHaveCount(0)
  expect(await isNarrow()).toBe(true)
  const data = { group: 'builtin', tool: null, enabled: false }
  expect((await page.request.patch('/api/v1/tools', { headers, data })).status()).toBe(403)
})
