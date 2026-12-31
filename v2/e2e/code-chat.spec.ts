import { expect, test, type Page } from '@playwright/test'
import { FAKE_MODEL } from './fakeAiSettings.ts'
import { linkRepository } from './linkedRepository.ts'

const API = '/api/v1'
const headers = { origin: 'http://localhost:3000' }

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

async function send<T>(page: Page, method: 'POST' | 'PATCH', path: string, data: object): Promise<T> {
  const response = await page.request.fetch(API + path, { method, data, headers })
  const text = await response.text()
  expect(response.ok(), `${method} ${path}: ${text}`).toBe(true)
  return (text === '' ? undefined : JSON.parse(text)) as T
}

/** Signs in and makes a project of its own, because projects cannot be deleted. */
async function start(page: Page, letter: string): Promise<string> {
  const key = `${letter}${Date.now().toString(36).toUpperCase().slice(-8)}`
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  // The dashboard shows the first projects by name, and another test looks for the seeded one there.
  await send(page, 'POST', '/projects', { name: `Workbench ${key}`, key })
  return key
}

/** Lists what the browser asks of any other machine. */
function foreignRequests(page: Page): string[] {
  const foreign: string[] = []
  page.on('request', (request) => {
    const { protocol, hostname } = new URL(request.url())
    if (protocol.startsWith('http') && hostname !== 'localhost') foreign.push(request.url())
  })
  return foreign
}

test('a file is opened, changed and saved as a draft', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(150_000)
  const foreign = foreignRequests(page)
  const problems: string[] = []
  page.on('pageerror', (error) => problems.push(error.message))
  const key = await start(page, 'C')
  await page.goto(`/projects/${key}/code`)
  await expect(page.getByText('No repository linked')).toBeVisible()

  const unlink = await linkRepository(key, {
    'README.md': '# Hello\n',
    'src/greet.ts': "export const greet = () => 'Hello'\n",
  })
  try {
    await page.reload()
    await expect(page.getByRole('link', { name: `adlc-e2e/${key.toLowerCase()}` })).toBeVisible()

    // Open a file in a folder. It cannot be typed in.
    const files = page.getByRole('navigation', { name: 'Files' })
    await files.getByRole('button', { name: 'src' }).click()
    await files.getByRole('link', { name: 'greet.ts' }).click()
    await expect(page).toHaveURL(/path=src%2Fgreet\.ts/)
    const file = page.getByRole('region', { name: 'src/greet.ts' })
    const text = file.locator('.view-lines')
    await expect(text).toContainText("greet = () => 'Hello'")
    await text.click()
    await page.keyboard.type('nothing')
    await expect(text).not.toContainText('nothing')

    // Edit, and be asked before leaving without saving.
    await file.getByRole('button', { name: 'Edit', exact: true }).click()
    await text.click()
    await page.keyboard.press('Control+End')
    await page.keyboard.type('// A draft of mine')
    await expect(file.getByText('unsaved changes')).toBeVisible()
    await page.getByRole('link', { name: 'Members' }).click()
    const leave = page.getByRole('dialog', { name: 'Leave without saving?' })
    await leave.getByRole('button', { name: 'Keep editing' }).click()
    await expect(leave).toBeHidden()

    await text.click()
    await page.keyboard.press('Control+s')
    await expect(file.getByText('draft saved')).toBeVisible()

    // The draft is there again after a reload, next to what is on the branch.
    await page.reload()
    await expect(text).toContainText('// A draft of mine')
    await file.getByRole('link', { name: 'Changes' }).click()
    await expect(file.locator('.monaco-diff-editor .line-insert').first()).toBeVisible()
    await expect(file.locator('.monaco-diff-editor .modified .view-lines:not(.line-delete)')).toContainText(
      '// A draft of mine',
    )

    // The draft can be committed.
    await page.getByRole('button', { name: /^Commit/ }).click()
    const commit = page.getByRole('dialog')
    await commit.getByLabel(/Message/).fill('Greet')
    await expect(commit.getByText('src/greet.ts')).toBeVisible()
    await page.keyboard.press('Escape')

    await file.getByRole('link', { name: 'Edit' }).click()
    await file.getByRole('button', { name: 'Discard' }).click()
    await page.getByRole('button', { name: 'Discard changes' }).click()
    await expect(file.getByRole('button', { name: 'Edit', exact: true })).toBeVisible()
    await expect(text).not.toContainText('draft of mine')
  } finally {
    await unlink()
  }
  expect(problems).toEqual([])
  expect(foreign).toEqual([])
})

test('assistants answer, ask before a change, and prepare a draft', async ({ page }) => {
  test.setTimeout(150_000)
  const foreign = foreignRequests(page)
  const key = await start(page, 'A')
  // An API that was already running may have a real provider. Then nothing is sent.
  const models = (await (await page.request.get(`${API}/ai/models`)).json()) as { defaultModel: string | null }
  expect(models.defaultModel, 'The API must use the fake AI provider. Stop the one that is running.').toBe(FAKE_MODEL)
  const { user } = (await (await page.request.get(`${API}/me`)).json()) as { user: { id: string } }
  await send(page, 'POST', `/projects/${key}/stories`, { title: 'Sign in with a passkey' })
  await send(page, 'POST', `/projects/${key}/stories/1/tasks`, { title: 'Write the form', assigneeId: user.id })

  // Send a message. The answer is shown while it is written.
  await page.goto('/chat')
  await page.getByRole('button', { name: 'New chat', exact: true }).click()
  await expect(page).toHaveURL(/\/chat\/[\w-]+$/)
  const box = page.getByRole('textbox', { name: 'Message' })
  const log = page.getByRole('log', { name: 'Conversation' })
  await box.fill('Hello')
  await box.press('Shift+Enter')
  await box.pressSequentially('again')
  await expect(box).toHaveValue('Hello\nagain')
  await box.press('Enter')
  await expect(log).toContainText('You said: Hello\nagain')
  await expect(box).toHaveValue('')
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()

  // Stop in the middle. What was read stays.
  await box.fill('Count slowly')
  await box.press('Enter')
  await expect(log).toContainText('number 5')
  await page.getByRole('button', { name: 'Stop' }).click()
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await expect(log).toContainText('This answer was cut off.')
  await expect(log).toContainText('number 5')
  await expect(log).not.toContainText('number 300')

  // Another specialist, in the same conversation, for this project.
  const pick = async (what: string, option: string | RegExp) => {
    const saved = page.waitForResponse((response) => response.request().method() === 'PATCH')
    await page.getByRole('combobox', { name: what }).click()
    await page.getByRole('option', { name: option }).click()
    expect((await saved).status()).toBe(200)
  }
  await pick('Assistant', 'Stories')
  await pick('Project', new RegExp(`^${key} `))

  // Approve one change and reject another.
  await box.fill('Add the task Check the keys')
  await box.press('Enter')
  const card = page.getByRole('region', { name: 'Approval: Add a task' })
  await expect(card).toContainText('Check the keys')
  await expect(card).toContainText(key)
  await card.getByRole('button', { name: 'Approve' }).click()
  await expect(log).toContainText('It worked.')
  await expect(card).toBeHidden()

  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await box.fill('Add the task Drop the tables')
  await box.press('Enter')
  await card.getByLabel(/Reason/).fill('Not that one')
  await card.getByRole('button', { name: 'Reject' }).click()
  await expect(log).toContainText('Add a task, rejected')
  await expect(log).toContainText('It did not happen.')
  await expect(card).toBeHidden()
  const { tasks } = (await (await page.request.get(`${API}/projects/${key}/stories/1/tasks`)).json()) as {
    tasks: { title: string }[]
  }
  expect(tasks.map(({ title }) => title)).toEqual(['Write the form', 'Check the keys'])

  // A draft becomes an agent only when it is submitted.
  await expect(page.getByRole('button', { name: 'Send' })).toBeVisible()
  await pick('Assistant', 'Agents')
  await box.fill(`Draft the agent Reviewer ${key}`)
  await box.press('Enter')
  const draft = page.getByRole('region', { name: 'Draft: New agent' })
  await draft.getByRole('button', { name: 'Review' }).click()
  const review = page.getByRole('dialog', { name: 'New agent' })
  await expect(review).toContainText('Read the change and say what is wrong.')
  await review.getByRole('button', { name: 'Submit' }).click()
  await expect(review).toBeHidden()

  // Everything is still there after a reload.
  await page.reload()
  await expect(log).toContainText('You said: Hello')
  // Once loaded, the page scrolls to the end, which can move the link away from under a click.
  await expect(async () => {
    await draft.getByRole('link', { name: `Reviewer ${key}` }).click()
    await expect(page).toHaveURL(new RegExp(`/projects/${key}/agents/`), { timeout: 10_000 })
  }).toPass()
  await expect(page.getByRole('heading', { name: `Reviewer ${key}` })).toBeVisible()

  // The task that is mine leads to its story.
  await page.goto(`/work-items?project=${key}`)
  const mine = page.getByRole('region', { name: 'My tasks' })
  await expect(mine.getByRole('listitem')).toHaveCount(1)
  await mine.getByRole('link').first().click()
  await expect(page).toHaveURL(new RegExp(`/projects/${key}/stories/1`))
  expect(foreign).toEqual([])
})

test('the profile is changed, and Git connections explain what is missing', async ({ page }) => {
  await start(page, 'P')
  await page.goto('/account?github=consent_denied')
  await expect(page.getByRole('alert').filter({ hasText: 'did not allow it on GitHub' })).toBeVisible()
  const name = page.getByLabel('Name')
  try {
    await name.fill('Asha the Admin')
    await page.getByRole('button', { name: 'Save' }).click()
    await expect(page.getByRole('heading', { name: 'Asha the Admin', level: 1 })).toBeVisible()
  } finally {
    // The other tests sign in by this name.
    await send(page, 'PATCH', '/me', { displayName: 'Asha Admin' })
  }

  await page.getByRole('link', { name: 'Git connections' }).click()
  await expect(page).toHaveURL('/settings/connections')
  await page.getByRole('button', { name: 'Add token' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByLabel(/Token/)).toHaveAttribute('type', 'password')
})
