import { expect, test, type Locator, type Page } from '@playwright/test'

/** Drags with the mouse, in steps, as a person does. */
async function drag(page: Page, card: Locator, target: Locator) {
  const from = (await card.boundingBox())!
  const to = (await target.boundingBox())!
  await page.mouse.move(from.x + 20, from.y + 15)
  await page.mouse.down()
  await page.mouse.move(from.x + 40, from.y + 25, { steps: 3 })
  await page.mouse.move(to.x + to.width / 2, to.y + 80, { steps: 12 })
  // The lifted card stays under the pointer.
  const lifted = (await page.locator('[data-slot="lifted-card"]').boundingBox())!
  expect(Math.abs(lifted.x + 20 - (to.x + to.width / 2))).toBeLessThan(30)
  const moved = page.waitForResponse((response) => response.url().endsWith('/move'))
  await page.mouse.up()
  expect((await moved).status()).toBe(200)
}

test('a story is created, moved over the board and completed', async ({ page, context }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(120_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const key = `S${Date.now().toString(36).toUpperCase().slice(-8)}`

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  const created = await page.request.post('/api/v1/projects', {
    data: { name: `Stories ${key}`, key },
    headers: { origin: 'http://localhost:3000' },
  })
  expect(created.status()).toBe(201)

  // Create, after the form has said what is missing.
  await page.goto(`/projects/${key}`)
  await expect(page.getByText('No stories yet')).toBeVisible()
  await page.getByRole('button', { name: 'New story' }).click()
  const dialog = page.getByRole('dialog', { name: 'New story' })
  await dialog.getByRole('button', { name: 'Create story' }).click()
  await expect(dialog.getByText('Give the story a title')).toBeVisible()
  await dialog.getByLabel('Title').fill('Sign in with a passkey')
  await dialog.getByRole('button', { name: 'Add criterion' }).click()
  await dialog.getByRole('textbox', { name: 'Criterion 1' }).fill('Works on a phone')
  await dialog.getByRole('button', { name: 'Create story' }).click()
  await expect(dialog).toBeHidden()

  const column = (name: string) => page.getByRole('region', { name, exact: true })
  const cardIn = (name: string) =>
    column(name)
      .getByRole('listitem')
      .filter({ hasText: `${key}-1` })
  await expect(cardIn('Draft')).toBeVisible()

  // A second window follows along.
  const other = await context.newPage()
  await other.goto(`/projects/${key}`)
  const otherColumn = (name: string) => other.getByRole('region', { name, exact: true })
  await expect(otherColumn('Draft').getByText('Sign in with a passkey')).toBeVisible()

  // Move.
  await drag(page, cardIn('Draft'), column('Ready'))
  await expect(cardIn('Ready')).toBeVisible()
  await expect(otherColumn('Ready').getByText('Sign in with a passkey')).toBeVisible()
  // And by keyboard, which picks the story up.
  await cardIn('Ready')
    .getByRole('button', { name: `Move ${key}-1` })
    .press('Space')
  await expect(page.locator('[data-slot="lifted-card"]')).toBeVisible()
  // Again, if the key came before the card was ready for it. There is no column further right that takes the card.
  await expect(async () => {
    await page.keyboard.press('ArrowRight')
    const [card, target] = await Promise.all([
      page.locator('[data-slot="lifted-card"]').boundingBox(),
      column('In progress').boundingBox(),
    ])
    expect(card!.x + card!.width / 2).toBeGreaterThan(target!.x)
  }).toPass()
  // The card can be there before the board knows it, and then it would drop where it was. The board tells screen readers.
  await expect(
    page.getByRole('status').filter({ hasText: 'moved over droppable area column-in_progress' }),
  ).toBeAttached()
  await page.keyboard.press('Space')
  await expect(cardIn('In progress').getByText('Asha Admin')).toBeVisible()

  // Work on it.
  await cardIn('In progress').getByRole('link', { name: 'Sign in with a passkey' }).click()
  await expect(page).toHaveURL(`/projects/${key}/stories/1`)
  const criterion = page.getByRole('checkbox', { name: 'Works on a phone' })
  await criterion.click()
  await expect(page.getByText('1 of 1 met')).toBeVisible()
  await expect(criterion).toBeEnabled()
  await page.getByLabel('New task').fill('Write the tests')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByText('0 of 1 done')).toBeVisible()
  await page.getByRole('combobox', { name: 'Status of Write the tests' }).click()
  await page.getByRole('option', { name: 'done' }).click()
  await expect(page.getByText('1 of 1 done')).toBeVisible()

  // Complete.
  await page.getByRole('button', { name: 'Send for review' }).click()
  await page.getByRole('button', { name: 'Mark done' }).click()
  await expect(page.getByRole('button', { name: 'Reopen' })).toBeVisible()
  await expect(page.getByText('moved it from in review to done')).toBeVisible()
  await expect(otherColumn('Done').getByText('Sign in with a passkey')).toBeVisible()
})
