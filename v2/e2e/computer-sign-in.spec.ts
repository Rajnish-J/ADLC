// VS Code signs in through the browser, and the person ends it in the web app (#237). The window of VS Code is played by
// the code of the extension that makes the request and takes the answer.
import { expect, test } from '@playwright/test'
import { BrowserSignIn } from '../apps/extension/src/platform/browserSignIn.js'
import { PlatformClient } from '../apps/extension/src/platform/client.js'
import { API_URL } from './vscodeWindow.js'

test.use({ actionTimeout: 20_000 })

test('a computer signs in with a yes in the browser, and is removed again', async ({ page }) => {
  test.setTimeout(120_000)
  const name = `Computer ${Date.now().toString(36)}`
  const browser = new BrowserSignIn()
  const nobody = new PlatformClient(API_URL, null)
  const { webUrl } = await nobody.signInPlace()
  const asked = browser.ask(webUrl, { name, editor: 'vscode', window: '4' })!

  // Nobody is signed in yet, and the request survives that.
  const { pathname, search } = new URL(asked.page)
  await page.goto(pathname + search)
  await page.getByRole('button', { name: 'Continue as Devi Developer' }).click()
  await expect(page.getByText(`Sign in VS Code on ${name}?`)).toBeVisible()
  await expect(page.getByRole('main')).toContainText('Devi Developer')
  const open = page.getByRole('button', { name: 'Open VS Code' })
  // A click before the page is ready does nothing.
  await expect(async () => {
    await page.getByRole('button', { name: 'Yes, sign in' }).click({ timeout: 1_000 })
    await expect(open).toBeVisible({ timeout: 10_000 })
  }).toPass({ timeout: 60_000 })

  const link = new URL((await open.getAttribute('href'))!)
  expect(link.href).toMatch(/^vscode:\/\/adlc\.adlc-extension\/signed-in\?/)
  expect(link.href).not.toContain('sdlc_pat_')
  expect(link.searchParams.get('windowId')).toBe('4')
  const [state, code] = [link.searchParams.get('state'), link.searchParams.get('code')]
  const thief = nobody.signInComputer({ code: code!, verifier: 'x'.repeat(43) })
  await expect(thief).rejects.toMatchObject({ code: 'invalid_code' })
  expect(browser.arrive(state, code)).toBe(true)
  const answer = await asked.answer
  if (!('proof' in answer)) throw new Error('The window got no answer.')
  const client = new PlatformClient(API_URL, await nobody.signInComputer(answer.proof))
  expect((await client.me()).user.displayName).toBe('Devi Developer')
  await expect(nobody.signInComputer(answer.proof)).rejects.toMatchObject({ code: 'invalid_code' })

  await page.goto('/settings/tokens')
  const computers = page.getByRole('region', { name: 'Computers with VS Code' })
  await expect(computers.getByRole('listitem').filter({ hasText: name })).toContainText('last used')
  await computers.getByRole('button', { name: `Remove ${name}` }).click()
  await page.getByRole('button', { name: 'Remove computer' }).click()
  await expect(computers.getByText(name)).toHaveCount(0)
  await expect(client.me()).rejects.toMatchObject({ failure: 'refused' })
})

test('a link that is not complete asks for nothing', async ({ page }) => {
  await page.goto('/connect?name=PC')
  await page.getByRole('button', { name: 'Continue as Devi Developer' }).click()
  await expect(page.getByRole('main')).toContainText('This link is not complete')
  await expect(page.getByRole('button', { name: 'Yes, sign in' })).toHaveCount(0)
})
