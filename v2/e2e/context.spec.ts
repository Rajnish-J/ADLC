// From a story to the context of its next run: the index, a package, a pinned piece, and the code it leads to.
import { linkRepository } from './linkedRepository.ts'
import { expect, test } from './vscodeWindow.ts'

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

const FILES = {
  'README.md': '# Shop\n',
  'src/payments/service.ts':
    'export class PaymentService {\n  charge(amount: number): number {\n    return amount\n  }\n\n' +
    '  retryFailedPayment(amount: number): number {\n    return this.charge(amount)\n  }\n}\n',
  'src/payments/service.test.ts':
    "import { PaymentService } from './service.ts'\n\nit('charges', () => {\n  new PaymentService().charge(1)\n})\n",
  'src/mail/newsletter.ts': 'export function sendNewsletter(): string {\n  return "news"\n}\n',
}

test('a piece that is pinned for a story is in the package of its next run', async ({ page, openWindow }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(180_000)
  // Projects cannot be deleted, so every run makes one of its own.
  const id = Date.now().toString(36).toUpperCase().slice(-8)
  const key = `X${id}`
  const main = page.locator('main')
  const send = async (path: string, data: object) => {
    const response = await page.request.post(`/api/v1${path}`, { data, headers: { origin: 'http://localhost:3000' } })
    expect(response.ok(), `POST ${path}: ${await response.text()}`).toBe(true)
  }

  await page.goto('/')
  await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
  await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  await send('/projects', { name: `Context ${id}`, key })
  await send(`/projects/${key}/stories`, { title: 'Retry a failed payment', description: 'And tell the newsletter.' })

  await test.step('a project without a repository gets an explanation, and a way to link one', async () => {
    await page.goto(`/projects/${key}/context`)
    await expect(main.getByText('No repository linked')).toBeVisible()
    await expect(main.getByText('What goes to the AI provider')).toBeVisible()
    await main.getByRole('link', { name: 'Link a repository on the Code tab' }).click()
    await expect(page).toHaveURL(new RegExp(`/projects/${key}/code$`))
  })

  const unlink = await linkRepository(key, FILES)
  try {
    await send(`/projects/${key}/context/rebuild`, {})
    await test.step('from the story to its package in two clicks', async () => {
      await page.goto(`/projects/${key}/stories/1`)
      await main.getByRole('link', { name: 'Context', exact: true }).click()
      // The page waits for the index on its own.
      await main.getByRole('button', { name: 'Show the package' }).click()
      const first = main.getByRole('region', { name: 'Change here, most likely' })
      await expect(first.getByText('src/payments/service.ts').first()).toBeVisible()
      await expect(main.getByText(/about [\d,]+ of 8,000 tokens/)).toBeVisible()
    })

    const pinned = { path: 'src/mail/newsletter.ts', symbol: 'sendNewsletter' }
    await test.step('pin a piece', async () => {
      await main.getByRole('button', { name: `Pin ${pinned.symbol}`, exact: true }).click()
      const chosen = main.getByRole('region', { name: `Chosen for ${key}-1` })
      await expect(chosen.getByText(pinned.path)).toBeVisible()
      await expect(main.getByText(/pinned for this story/)).toBeVisible()
    })

    await test.step('it opens the code at its lines', async () => {
      await main.getByRole('link', { name: `${pinned.path}:1-3` }).click()
      await expect(page).toHaveURL(/lines=1-3/)
      const file = page.getByRole('region', { name: pinned.path })
      await expect(file.locator('.marked-line')).toHaveCount(3)
      await expect(file.getByText('has changed since')).toBeHidden()
    })

    await test.step('the first step of the next run gets it', async () => {
      const vscode = await openWindow(page.request, key)
      const runId = await vscode.start(1)
      const { package: given } = await vscode.context(runId, await vscode.step(runId))
      expect(given.pieces).toContainEqual(expect.objectContaining({ ...pinned, pinned: true }))
    })

    await test.step('search and map lead through the code', async () => {
      await page.goto(`/projects/${key}/context?view=search`)
      await main.getByRole('searchbox').fill('PaymentService.charge')
      await main.getByRole('searchbox').press('Enter')
      await main.getByRole('link', { name: 'Show PaymentService.charge on the map' }).click()
      const callers = main.getByRole('region', { name: 'Called by' })
      await expect(callers.getByRole('link', { name: 'PaymentService.retryFailedPayment' })).toBeVisible()
    })

    await test.step('an owner sees how much code there is before it goes to the AI provider', async () => {
      await page.goto(`/projects/${key}/context?view=health`)
      await expect(main.getByText(/Now that is \d+ pieces from 4 files/)).toBeVisible()
      await expect(main.getByRole('checkbox', { name: 'Also find code by its meaning' })).not.toBeChecked()
    })
  } finally {
    await unlink()
  }
})
