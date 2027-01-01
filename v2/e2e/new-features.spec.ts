// What came from Harness, as one person uses it in one go (#236): a provider, its model, an MCP server, an agent in a chat,
// an answer that is rated, and what was remembered. Each part has a test of its own with the details.
import { expect, test } from '@playwright/test'
import { startFakeMcp } from '../apps/api/src/mcp/fakeMcpServer.js'
import { FAKE_AI_PORT } from './fakeAiSettings.ts'

const headers = { origin: 'http://localhost:3000' }
test.use({ actionTimeout: 20_000 })

test('from a new provider to an answer that is remembered', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(240_000)
  const id = Date.now().toString(36)
  const [provider, server, fact] = [`Journey ${id}`, `Tickets ${id}`, `I like short answers ${id}`]
  const mcp = await startFakeMcp()
  const main = page.getByRole('main')
  const dialog = page.getByRole('dialog')
  const listed = async (path: string) =>
    Object.values((await (await page.request.get(path)).json()) as Record<string, { id: string; name: string }[]>)
      .filter(Array.isArray)
      .flat()

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  try {
    await test.step('add a provider', async () => {
      await page.goto('/settings/providers')
      await page.getByRole('button', { name: 'Add provider' }).click()
      await dialog.getByRole('combobox', { name: 'Provider' }).click()
      await page.getByRole('option', { name: 'OpenAI-compatible' }).click()
      await dialog.getByLabel('Name').fill(provider)
      await dialog.getByLabel('Address').fill(`http://127.0.0.1:${FAKE_AI_PORT}/v1`)
      await dialog.getByLabel('Key').fill('made-up-journey-key')
      await dialog.getByRole('button', { name: 'Add provider' }).click()
      const row = main.getByRole('listitem').filter({ hasText: provider })
      await row.getByRole('button', { name: 'Test' }).click()
      await expect(row).toContainText('it works and lists 2 models')
    })

    await test.step('connect an MCP server', async () => {
      await page.goto('/settings/mcp')
      await page.getByRole('button', { name: 'Add server' }).click()
      await dialog.getByLabel('Name').fill(server)
      await dialog.getByLabel('Address').fill(mcp.url)
      await dialog.getByLabel('Token').fill('made-up-journey-token')
      await dialog.getByRole('button', { name: 'Add server' }).click()
      await expect(dialog).toBeHidden()
      const row = main.getByRole('listitem').filter({ hasText: server })
      await expect(row).toContainText('it works and has 2 tools')
      expect(mcp.seen.at(-1)!.headers.authorization).toBe('Bearer made-up-journey-token')
    })

    const box = page.getByRole('textbox', { name: 'Message' })
    const log = page.getByRole('log')
    const attached = page.getByRole('list', { name: 'Attached' }).getByRole('listitem')
    const say = async (text: string) => {
      await box.fill(text)
      await box.press('Enter')
    }
    await test.step('attach an agent and the server, and pick the model', async () => {
      await page.goto('/projects/DEMO/agents')
      await main.getByRole('link', { name: 'Planner' }).first().click()
      await page.getByRole('button', { name: 'Use in chat' }).click()
      await expect(attached).toHaveText([/Planner/])
      await box.click()
      await page.keyboard.type(`/${id}`)
      const menu = page.getByRole('listbox', { name: 'Attach to this chat' })
      await expect(menu.getByRole('option', { selected: true })).toContainText(server)
      await page.keyboard.press('Enter')
      await expect(attached).toHaveCount(2)
      const picker = page.getByRole('combobox', { name: 'Model', exact: true })
      await picker.click()
      await page.keyboard.type(`${provider} other`)
      await page.getByRole('option').click()
      await expect(picker).toContainText('fake-other')
    })

    await test.step('read an answer that used the server, and rate it', async () => {
      await say('Write on the server')
      const card = page.getByRole('region', { name: /^Approval: / })
      await expect(card).toContainText(server)
      expect(mcp.count('tools/call')).toBe(0)
      await card.getByRole('button', { name: 'Approve' }).click()
      await expect(log).toContainText('It worked.')
      expect(mcp.count('tools/call')).toBe(1)
      await expect(log).toContainText('fake-other, 2,400 tokens in')
      const good = log.getByRole('button', { name: 'Good answer' }).last()
      await good.click()
      await expect(good).toHaveAttribute('aria-pressed', 'true')
    })

    await test.step('find what it remembered', async () => {
      await say(`Remember that ${fact}`)
      await expect(log.getByText('for all your chats')).toBeVisible()
      await page.goto('/projects/DEMO/memory')
      await page.getByRole('navigation', { name: 'Whose memory' }).getByRole('link', { name: 'Yours' }).click()
      const row = main.getByRole('listitem').filter({ hasText: fact })
      await expect(row).toHaveCount(1)
      await row.getByRole('button', { name: 'Delete' }).click()
      await page.getByRole('button', { name: 'Forget it' }).click()
      await expect(row).toHaveCount(0)
    })
    // The secrets went to their servers, and never back to the browser.
    await page.goto('/settings/mcp')
    await expect(main).toContainText(server)
    expect(await page.content()).not.toMatch(/made-up-journey/)
  } finally {
    for (const [path, name] of [
      ['/api/v1/mcp/servers', server],
      ['/api/v1/ai/providers', provider],
    ] as const) {
      for (const one of (await listed(path)).filter((row) => row.name === name)) {
        await page.request.delete(`${path}/${one.id}`, { headers })
      }
    }
    await mcp.close()
  }
})
