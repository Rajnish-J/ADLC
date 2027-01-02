// One GitHub account for the web app and VS Code (#245). GitHub is a stand-in: e2e/fakeGitHub.ts for the API, and a page
// of this file for the browser.
import { expect, test as base, type Page } from '@playwright/test'
import { and, eq, gte, inArray } from 'drizzle-orm'
import { BrowserSignIn } from '../apps/extension/src/platform/browserSignIn.js'
import { PlatformClient } from '../apps/extension/src/platform/client.js'
import { withDb } from '../apps/api/src/db/client.js'
import { githubUserTokens, notifications, oauthIdentities } from '../apps/api/src/db/schema.js'
import { GITHUB_ACCOUNT } from './fakeGitHub.js'
import { databaseUrl } from './linkedRepository.js'
import { API_URL } from './vscodeWindow.js'

const PERSON = 'Owen Owner'
const ACCOUNT = `@${GITHUB_ACCOUNT.login}`

/** Takes away what these tests connected, and nothing that somebody connected by hand. */
async function forgetAccount(since: Date): Promise<void> {
  const id = String(GITHUB_ACCOUNT.id)
  await withDb(databaseUrl(), (db) =>
    db.transaction(async (tx) => {
      const isLinked = and(eq(oauthIdentities.provider, 'github'), eq(oauthIdentities.providerAccountId, id))
      const people = [
        ...(await tx.delete(githubUserTokens).where(eq(githubUserTokens.githubAccountId, id)).returning()),
        ...(await tx.delete(oauthIdentities).where(isLinked).returning()),
      ].map(({ userId }) => userId)
      if (people.length === 0) return
      await tx
        .delete(notifications)
        .where(
          and(
            inArray(notifications.userId, people),
            inArray(notifications.kind, ['identity.linked', 'github.token_saved']),
            gte(notifications.createdAt, since),
          ),
        )
    }),
  )
}

const test = base.extend<{ clean: void }>({
  clean: [
    // eslint-disable-next-line no-empty-pattern -- Playwright reads what a fixture needs from this pattern.
    async ({}, use) => {
      const since = new Date()
      await forgetAccount(since)
      await use()
      await forgetAccount(since)
    },
    { auto: true },
  ],
})
test.use({ actionTimeout: 20_000 })

/** The window of VS Code asks for a sign-in, as after "Continue with GitHub". */
async function askFromVsCode(name: string) {
  const browser = new BrowserSignIn()
  const nobody = new PlatformClient(API_URL, null)
  const { webUrl } = await nobody.signInPlace()
  const asked = browser.ask(webUrl, { name, editor: 'vscode', method: 'github' })!
  const { pathname, search } = new URL(asked.page)
  return {
    page: pathname + search,
    /** Takes the link that opens VS Code. */
    finish: async (href: string) => {
      const link = new URL(href)
      expect(browser.arrive(link.searchParams.get('state'), link.searchParams.get('code'))).toBe(true)
      const answer = await asked.answer
      if (!('proof' in answer)) throw new Error('The window got no answer.')
      return new PlatformClient(API_URL, await nobody.signInComputer(answer.proof))
    },
  }
}

const inAttribute = (url: string) => url.replaceAll('&', '&amp;')

/** The page of GitHub where the person allows it. */
async function standInForGitHub(page: Page): Promise<void> {
  // Playwright does not see where a redirect leads, and the real GitHub would answer. So the page goes there by itself.
  await page.route('**/api/auth/github/connect/start?**', async (route) => {
    const response = await route.fetch({ maxRedirects: 0 })
    const { location, 'set-cookie': cookie } = response.headers()
    await route.fulfill({
      contentType: 'text/html',
      headers: { 'set-cookie': cookie! },
      body: `<meta http-equiv="refresh" content="0;url=${inAttribute(location!)}">`,
    })
  })
  await page.route('https://github.com/**', async (route) => {
    expect(new URL(route.request().url()).pathname).toBe('/login/oauth/authorize')
    const asked = new URL(route.request().url()).searchParams
    const back = new URL(asked.get('redirect_uri')!)
    back.searchParams.set('code', 'e2e-code')
    back.searchParams.set('state', asked.get('state')!)
    await route.fulfill({ contentType: 'text/html', body: `<a href="${inAttribute(back.href)}">Authorize ADLC</a>` })
  })
}

/** Says yes to the computer. A click before the page is ready does nothing. */
async function sayYes(page: Page): Promise<string> {
  const open = page.getByRole('button', { name: 'Open VS Code' })
  await expect(async () => {
    await page.getByRole('button', { name: 'Yes, sign in' }).click({ timeout: 1_000 })
    await expect(open).toBeVisible({ timeout: 10_000 })
  }).toPass({ timeout: 60_000 })
  return (await open.getAttribute('href'))!
}

test('links GitHub on the way from VS Code, and keeps both in sync', async ({ page }) => {
  test.setTimeout(180_000)
  await standInForGitHub(page)
  const name = `Computer ${Date.now().toString(36)}`
  const asked = await askFromVsCode(name)
  await page.goto(asked.page)
  await page.getByRole('button', { name: `Continue as ${PERSON}` }).click()

  // The person is asked once to link GitHub, and then about the computer.
  await expect(page.getByText('Link GitHub to your account?')).toBeVisible()
  await expect(page.getByRole('button', { name: 'Yes, sign in' })).toHaveCount(0)
  await page.getByRole('button', { name: 'Link GitHub' }).click()
  await page.getByRole('link', { name: 'Authorize ADLC' }).click()
  await expect(page.getByText('GitHub is connected.')).toBeVisible()
  const href = await sayYes(page)
  expect(href).not.toMatch(/sdlc_pat_|github_pat_|ghu_/)
  const client = await asked.finish(href)
  try {
    expect((await client.me()).user.displayName).toBe(PERSON)
    expect(await client.gitHubAccount()).toMatchObject({ kind: 'app', login: GITHUB_ACCOUNT.login })

    // The next computer is not asked to link again.
    const next = await askFromVsCode(name)
    await page.goto(next.page)
    await expect(page.getByText(`Sign in VS Code on ${name}?`)).toBeVisible()

    // A token saved in VS Code shows in the web app without a reload.
    await page.goto('/account')
    await expect(page.getByText(ACCOUNT)).toBeVisible()
    await expect(page.getByText('Through the GitHub App')).toBeVisible()
    await client.saveGitHubToken({ token: `github_pat_${'e'.repeat(20)}1234` })
    await expect(page.getByText('Token ending in 1234')).toBeVisible()

    // Disconnected in the web app, VS Code hears of it.
    const stop = new AbortController()
    const heard: string[] = []
    const listening = (async () => {
      for await (const { type } of client.events(stop.signal)) heard.push(type)
    })()
    try {
      await expect.poll(() => heard).toContain('ready')
      await expect(async () => {
        await page.getByRole('button', { name: 'Disconnect' }).first().click({ timeout: 1_000 })
        await expect(page.getByRole('dialog')).toBeVisible({ timeout: 2_000 })
      }).toPass({ timeout: 30_000 })
      await page.getByRole('dialog').getByRole('button', { name: 'Disconnect' }).click()
      await expect.poll(() => heard).toContain('account.changed')
      expect(await client.gitHubAccount()).toBeNull()
      await expect(page.getByRole('button', { name: 'Use a personal access token' })).toBeVisible()
    } finally {
      stop.abort()
      await listening
    }
  } finally {
    await client.revokeToken()
  }
})
