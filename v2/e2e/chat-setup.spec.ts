// Setting up a chat: attaching an agent and a tool, by mouse and by keyboard, and the modes (#218).
import { expect, test } from '@playwright/test'

test.use({ actionTimeout: 20_000 })

test('an agent and a tool are attached, stay after a reload, and the mode decides about tools', async ({ page }) => {
  test.setTimeout(180_000)
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Owen Owner' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()

  await page.goto('/projects/DEMO/agents')
  await page.getByRole('main').getByRole('link', { name: 'Planner' }).first().click()
  await page.getByRole('button', { name: 'Use in chat' }).click()
  const attached = page.getByRole('list', { name: 'Attached' })
  await expect(attached.getByRole('listitem')).toHaveText(/Planner/)

  // Only the keyboard. The focus stays in the box, which names the marked choice.
  const box = page.getByRole('textbox', { name: 'Message' })
  const menu = page.getByRole('listbox', { name: 'Attach to this chat' })
  await box.click()
  await page.keyboard.type('Please /change')
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await page.keyboard.type(' /change')
  const marked = menu.getByRole('option', { selected: true })
  const first = await marked.innerText()
  await expect(box).toHaveAttribute('aria-activedescendant', (await marked.getAttribute('id'))!)
  await page.keyboard.press('ArrowDown')
  await expect(marked).not.toHaveText(first)
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('Enter')
  await expect(attached.getByRole('listitem')).toHaveCount(2)
  await expect(box).toHaveValue('Please /change ')
  await expect(box).toBeFocused()

  // The same with the mouse. An address in the text is no slash command.
  await box.fill('https://example.com/change')
  await expect(menu).toHaveCount(0)
  await box.fill('')
  await page.getByRole('button', { name: 'Attach', exact: true }).click()
  await expect(menu).toBeVisible()
  await page.keyboard.press('Escape')
  await box.fill('')

  const say = async (text: string) => {
    await box.fill(text)
    await box.press('Enter')
  }
  const log = page.getByRole('log')
  const pickMode = async (name: string) => {
    await page.getByRole('combobox', { name: 'Mode', exact: true }).click()
    await page.getByRole('option', { name, exact: true }).click()
    await expect(page.getByRole('combobox', { name: 'Mode', exact: true })).toContainText(name)
  }
  await say('How many tools do you have?')
  await expect(log).toContainText(/I have [1-9]\d* tools\./)

  await pickMode('Ask first')
  await say('List the stories')
  const card = page.getByRole('region', { name: /^Approval: / })
  await expect(card).toContainText('It only looks something up.')
  await card.getByRole('button', { name: 'Approve' }).click()
  await expect(log).toContainText('It worked.')

  await pickMode('Chat only')
  await expect(page.getByText('Uses no tools.')).toBeVisible()
  await page.reload()
  await expect(attached.getByRole('listitem')).toHaveCount(2)
  await expect(page.getByRole('combobox', { name: 'Mode', exact: true })).toContainText('Chat only')
  await say('How many tools do you have?')
  await expect(log).toContainText('I have 0 tools.')

  await page.getByRole('button', { name: 'Remove Planner' }).click()
  await expect(attached.getByRole('listitem')).toHaveCount(1)
})

test('the step that picks tools can be read, and switched off for a chat', async ({ page }) => {
  test.setTimeout(120_000)
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Owen Owner' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  await page.goto('/chat')
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  const box = page.getByRole('textbox', { name: 'Message' })
  await expect(box).toBeVisible()

  // Many tools need an MCP server, which these tests do not have, so the stream is made up.
  const selection = {
    ...{ by: 'model', total: 41, ms: 800, reason: 'The message is about open issues.' },
    picked: [{ name: 'mcp__github__list_issues', label: 'List issues (GitHub)' }],
  }
  const events = [
    { type: 'selection', selection },
    { type: 'text', text: 'There are two.' },
    { type: 'done', reason: 'complete' },
  ]
  await page.route('**/turns', (route) =>
    route.fulfill({
      contentType: 'text/event-stream',
      body: events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join(''),
    }),
  )
  // The saved chat does not have this answer, so it must not take its place.
  await page.route(/\/chat\/sessions\/[^/]+$/, (route) =>
    route.request().method() === 'GET' ? route.abort() : route.continue(),
  )
  await box.fill('Which issues are open?')
  await box.press('Enter')
  const log = page.getByRole('log')
  await log.getByText('1 of 41 tools picked').click()
  await expect(log).toContainText('The message is about open issues.')
  await expect(log).toContainText('List issues (GitHub)')

  await page.getByText(/^\d+ of \d+ tools available$/).click()
  const setting = page.getByRole('checkbox', { name: 'With many tools, pick those that a message needs' })
  await expect(setting).toBeChecked()
  const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
  await setting.click()
  expect((await saved).status()).toBe(200)
  await page.reload()
  await page.getByText(/^\d+ of \d+ tools available$/).click()
  await expect(setting).not.toBeChecked()
})
