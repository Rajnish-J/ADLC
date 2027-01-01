import { expect, test } from '@playwright/test'

const headers = { origin: 'http://localhost:3000' }

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

test('a new workflow starts with agents, and a step gets a prompt, fewer tools and a condition', async ({ page }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(150_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const key = `W${Date.now().toString(36).toUpperCase().slice(-8)}`
  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const made = await page.request.post('/api/v1/projects', { data: { name: `Settings ${key}`, key }, headers })
  expect(made.ok()).toBe(true)

  await page.goto(`/projects/${key}/workflow/new`)
  const canvas = page.getByRole('region', { name: 'Canvas' })
  const settings = page.getByRole('region', { name: 'Settings', exact: true })
  const step = (name: string) => canvas.getByRole('group', { name: new RegExp(`^${name}, `) })
  const choose = async (label: string, option: string) => {
    await settings.getByLabel(label, { exact: true }).click()
    await page.getByRole('option', { name: option, exact: true }).click()
  }

  const start = page.getByRole('region', { name: 'Start with agents' })
  await start.getByRole('button', { name: 'Planner' }).click()
  await start.getByRole('button', { name: 'Implementer' }).click()
  await expect(start.getByRole('button', { name: '2. Implementer' })).toBeVisible()
  await start.getByRole('button', { name: 'Add these steps' }).click()
  await expect(start).toHaveCount(0)
  await expect(canvas.locator('.react-flow__edge')).toHaveCount(3)
  await expect(page.getByText('No problems found')).toBeVisible()

  // The prompt can insert what the step before found.
  await canvas.getByRole('button', { name: 'Fit View' }).click()
  await step('Implementer').click()
  const prompt = settings.getByLabel('Prompt', { exact: true })
  await prompt.fill('Do this plan: ')
  await choose('Insert a value into the prompt', 'Planner: the result')
  await expect(prompt).toHaveValue('Do this plan: {{ agent.output }}')
  await prompt.fill('Do this plan: {{ agent.output }} {{ gone.output }}')
  await expect(page.getByText('names the step "gone", which does not exist.')).toBeVisible()
  await prompt.fill('Do this plan: {{ agent.output }}')
  await expect(page.getByText('No problems found')).toBeVisible()

  // A tool less, a limit, and the run goes on after an error.
  const tools = settings.getByRole('group', { name: 'Tools' })
  const first = tools.getByRole('button').first()
  await expect(first).toHaveAttribute('aria-pressed', 'true')
  const tool = (await first.textContent())!
  await first.click()
  await expect(first).toHaveAttribute('aria-pressed', 'false')
  await settings.getByLabel('Most requests to the model').fill('12')
  await choose('After an error', 'Go on with the next step')

  // A condition that asks how the step ended, in the form and as text.
  await page.getByRole('button', { name: 'Add Condition' }).click()
  await settings.getByLabel('Variable', { exact: true }).fill('System.Steps.agent-2.status')
  await choose('Comparison', 'is')
  await settings.getByLabel('Value', { exact: true }).fill('succeeded')
  await settings.getByRole('button', { name: 'Text', exact: true }).click()
  const text = settings.getByLabel('Condition as text')
  await expect(text).toHaveValue('=System.Steps.agent-2.status = "succeeded"')
  await text.fill('=1 < Local.Count')
  await expect(settings.getByText('The form cannot show this condition')).toBeVisible()
  await text.fill('=Local.Done Or Local.Count > 3')
  await settings.getByRole('button', { name: 'Form', exact: true }).click()
  await expect(settings.getByRole('group', { name: 'Row 2' }).getByLabel('Value', { exact: true })).toHaveValue('3')

  await page.getByRole('button', { name: 'Create workflow' }).click()
  await expect(page).toHaveURL(new RegExp(`/projects/${key}/workflow/[^/]+/edit$`))
  const id = page.url().split('/').at(-2)!
  const saved = await (await page.request.get(`/api/v1/projects/${key}/workflows/${id}`)).json()
  const nodes = new Map<string, { data: Record<string, unknown> }>(
    saved.spec.nodes.map((node: { id: string }) => [node.id, node]),
  )
  expect(nodes.get('agent')!.data).not.toHaveProperty('prompt')
  expect(nodes.get('agent-2')!.data).toMatchObject({
    prompt: 'Do this plan: {{ agent.output }}',
    maxTurns: 12,
    onError: 'continue',
  })
  expect(nodes.get('agent-2')!.data.tools).not.toContain(tool)
  expect(nodes.get('condition')!.data).toMatchObject({ predicate: '=Local.Done Or Local.Count > 3' })
})
