// The Content-Security-Policy (#133): sign-in, the theme, the code editor and live events work under it, and the
// browser reports no violation.
import { expect, test, type Page } from '@playwright/test'
import { linkRepository } from './linkedRepository.ts'

const headers = { origin: 'http://localhost:3000' }

// A step that cannot be done fails at once, not at the end of the long timeout.
test.use({ actionTimeout: 20_000 })

/** Collects every violation the page reports, through the DOM event and the console. */
async function watchViolations(page: Page): Promise<string[]> {
  const violations: string[] = []
  await page.exposeFunction('reportCspViolation', (text: string) => violations.push(text))
  // As text: the tests are compiled without the types of the DOM.
  await page.addInitScript({
    content: `document.addEventListener('securitypolicyviolation', (event) =>
      window.reportCspViolation(event.violatedDirective + ' blocked ' + (event.blockedURI || 'inline')))`,
  })
  page.on('console', (message) => {
    if (/Content Security Policy/i.test(message.text())) violations.push(message.text())
  })
  return violations
}

test('pages work under the Content-Security-Policy', async ({ page, context }) => {
  // It visits several pages, and the first visit of each compiles it.
  test.setTimeout(150_000)
  const violations = await watchViolations(page)
  const key = `P${Date.now().toString(36).toUpperCase().slice(-8)}`

  await test.step('every page has the policy, with a new nonce each time', async () => {
    const policy = async () => (await page.request.get('/login')).headers()['content-security-policy'] ?? ''
    const [first, second] = [await policy(), await policy()]
    expect(first).toMatch(/script-src 'self' 'nonce-[^']+' 'strict-dynamic'/)
    expect(first).not.toContain("'unsafe-inline' 'nonce")
    expect(first).toContain("object-src 'none'")
    expect(first).not.toBe(second)
  })

  await test.step('the theme script runs before the page is drawn', async () => {
    // Before signing in, because a theme saved in the account wins over the one of the browser.
    await page.goto('/login')
    // The server does not know the theme, so only the inline script, which needs the nonce, can set the class.
    await page.evaluate(() => localStorage.setItem('theme', 'dark'))
    await page.reload()
    await expect(page.locator('html')).toHaveClass(/\bdark\b/)
    await page.evaluate(() => localStorage.setItem('theme', 'light'))
    await page.reload()
    await expect(page.locator('html')).not.toHaveClass(/\bdark\b/)
  })

  await test.step('sign in', async () => {
    await page.goto('/')
    await page.getByRole('button', { name: 'Continue as Asha Admin' }).click()
    await expect(page.getByRole('heading', { name: 'Dashboard', level: 1 })).toBeVisible()
  })

  const created = await page.request.post('/api/v1/projects', { data: { name: `Policy ${key}`, key }, headers })
  expect(created.status()).toBe(201)

  await test.step('live events reach the page', async () => {
    await page.goto(`/projects/${key}`)
    await expect(page.getByText('No stories yet')).toBeVisible()
    // Another window adds a story; this page hears of it over the event stream and loads again.
    const other = await context.newPage()
    const story = await other.request.post(`/api/v1/projects/${key}/stories`, {
      data: { title: 'Heard over the stream' },
      headers,
    })
    expect(story.status()).toBe(201)
    await other.close()
    await expect(page.getByText('Heard over the stream')).toBeVisible()
  })

  await test.step('the code editor and its worker load', async () => {
    const unlink = await linkRepository(key, { 'src/greet.ts': "export const greet = () => 'Hello'\n" })
    try {
      await page.goto(`/projects/${key}/code?branch=main&path=src%2Fgreet.ts`)
      const file = page.getByRole('region', { name: 'src/greet.ts' })
      await expect(file.locator('.view-lines')).toContainText("greet = () => 'Hello'")
      // The diff runs in the editor's worker.
      await file.getByRole('button', { name: 'Edit', exact: true }).click()
      await file.locator('.view-lines').click()
      await page.keyboard.press('Control+End')
      await page.keyboard.type('// changed')
      await file.getByRole('button', { name: 'Save draft' }).click()
      await expect(file.getByText('draft saved')).toBeVisible()
      await file.getByRole('link', { name: 'Changes' }).click()
      await expect(file.locator('.monaco-diff-editor .line-insert').first()).toBeVisible()
    } finally {
      await unlink()
    }
  })

  expect(violations).toEqual([])
})
