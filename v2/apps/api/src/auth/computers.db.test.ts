import { createHash, randomBytes } from 'node:crypto'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { auditLog, computerSignInCodes, notifications, personalAccessTokens, sessions, users } from '../db/schema.js'
import { FAILURE_LIMIT } from '../rateLimit.js'

let api: Awaited<ReturnType<typeof openTestApi>>
beforeAll(async () => {
  api = await openTestApi({ signIn: ['github'] })
})
afterAll(() => api?.close())

/** What one window knows, as the extension makes it. */
function newWindow() {
  const verifier = randomBytes(32).toString('base64url')
  return { verifier, challenge: createHash('sha256').update(verifier).digest('base64url') }
}
type Person = Awaited<ReturnType<typeof person>>
/** Somebody in the web app. */
async function person() {
  const { id, signIn } = await api.person(null)
  return { id, call: await signIn() }
}

async function allow(who: Person, challenge: string, name = 'LAPTOP') {
  const response = await who.call('POST', '/tokens/computers', { name, challenge })
  expect(response.statusCode).toBe(201)
  return response.json<{ code: string }>().code
}
/** Each call from its own address, so that the failures of one test do not count for another. */
const exchange = (payload: object, remoteAddress = `10.0.${Math.floor(Math.random() * 250)}.${randomBytes(1)[0]}`) =>
  api.app.inject({ method: 'POST', url: '/api/v1/sign-in/computer', payload, remoteAddress })
async function signIn(who: Person, name?: string) {
  const { verifier, challenge } = newWindow()
  const response = await exchange({ code: await allow(who, challenge, name), verifier })
  expect(response.statusCode).toBe(201)
  return response.json<{ token: string; accessToken: { id: string } }>()
}
const meWith = (token: string) =>
  api.app.inject({ method: 'GET', url: '/api/v1/me', headers: { authorization: `Bearer ${token}` } })
const change = (id: string, values: Record<string, unknown>) =>
  api.db.update(personalAccessTokens).set(values).where(eq(personalAccessTokens.id, id))

it('tells where the web app is and how to sign in there, before anybody is signed in', async () => {
  const response = await api.app.inject({ method: 'GET', url: '/api/v1/sign-in' })
  expect([response.statusCode, response.json()]).toEqual([200, { webUrl: 'http://localhost:3000', signIn: ['github'] }])
})

it('signs a computer in without an end date, listed with its name', async () => {
  const ada = await person()
  const { token, accessToken } = await signIn(ada, 'Zoës MacBook')
  expect(accessToken).toMatchObject({ kind: 'computer', name: 'Zoës MacBook', expiresAt: null })
  const me = await meWith(token)
  expect([me.statusCode, me.json().user.id]).toEqual([200, ada.id])
  const { tokens } = (await ada.call('GET', '/tokens')).json()
  expect(tokens[0]).toMatchObject({ id: accessToken.id, kind: 'computer', lastUsedAt: expect.any(String) })
  const [row] = await api.db.select().from(personalAccessTokens).where(eq(personalAccessTokens.id, accessToken.id))
  expect(row!.tokenHash).toMatch(/^[0-9a-f]{64}$/)
  expect(JSON.stringify(row)).not.toContain(token)
})

it('still works after years without any use, unlike a token that was copied', async () => {
  const ada = await person()
  const { token, accessToken } = await signIn(ada)
  const copied = (await ada.call('POST', '/tokens', { name: 'Script', expiresInDays: 365 })).json()
  // The clock of the database decides, and it cannot be set. So everything moves back by ten years instead.
  const back = (name: string) => sql.raw(`${name} - interval '10 years'`)
  await change(accessToken.id, { createdAt: back('created_at'), lastUsedAt: back('created_at') })
  await change(copied.accessToken.id, { createdAt: back('created_at'), expiresAt: back('expires_at') })
  expect((await meWith(token)).statusCode).toBe(200)
  expect((await meWith(copied.token)).statusCode).toBe(401)
})

it('needs an end date for every token that was copied', async () => {
  const ada = await person()
  const { accessToken } = (await ada.call('POST', '/tokens', { name: 'Script' })).json()
  await expect(change(accessToken.id, { expiresAt: null })).rejects.toThrow()
})

it('takes a code once', async () => {
  const { verifier, challenge } = newWindow()
  const code = await allow(await person(), challenge)
  const answers = await Promise.all([exchange({ code, verifier }), exchange({ code, verifier })])
  expect(answers.map(({ statusCode }) => statusCode).sort()).toEqual([201, 400])
  const again = await exchange({ code, verifier })
  expect([again.statusCode, again.json().error]).toEqual([400, 'invalid_code'])
})

it('is no use to somebody who stole the code, and does not hurt the window that asked', async () => {
  const mine = newWindow()
  const code = await allow(await person(), mine.challenge)
  for (const verifier of [newWindow().verifier, mine.challenge]) {
    expect((await exchange({ code, verifier })).statusCode).toBe(400)
  }
  expect((await exchange({ code })).statusCode).toBe(400)
  expect((await exchange({ code, verifier: mine.verifier })).statusCode).toBe(201)
})

it('refuses a code after a few minutes, and forgets it', async () => {
  const ada = await person()
  const { verifier, challenge } = newWindow()
  const code = await allow(ada, challenge)
  const ofAda = eq(computerSignInCodes.userId, ada.id)
  const [row] = await api.db.select().from(computerSignInCodes).where(ofAda)
  expect(JSON.stringify(row)).not.toContain(code)
  const left = row!.expiresAt.getTime() - Date.now()
  expect(left).toBeGreaterThan(3 * 60_000)
  expect(left).toBeLessThan(7 * 60_000)
  await api.db
    .update(computerSignInCodes)
    .set({ expiresAt: sql`now()` })
    .where(ofAda)
  expect((await exchange({ code, verifier })).statusCode).toBe(400)
  await allow(await person(), newWindow().challenge)
  expect(await api.db.select().from(computerSignInCodes).where(ofAda)).toEqual([])
})

it('needs a person in the web app who signed in a moment ago', async () => {
  const ada = await person()
  const { token } = await signIn(ada)
  const input = { name: 'LAPTOP', challenge: newWindow().challenge }
  const withToken = await api.app.inject({
    method: 'POST',
    url: '/api/v1/tokens/computers',
    headers: { authorization: `Bearer ${token}` },
    payload: input,
  })
  expect([withToken.statusCode, withToken.json().error]).toEqual([403, 'session_required'])
  await api.db
    .update(sessions)
    .set({ createdAt: sql`now() - interval '11 minutes'` })
    .where(eq(sessions.userId, ada.id))
  const late = await ada.call('POST', '/tokens/computers', input)
  expect([late.statusCode, late.json().error]).toEqual([403, 'recent_sign_in_required'])
})

it('is in the audit log and tells the person, without the token', async () => {
  const ada = await person()
  const { token, accessToken } = await signIn(ada, 'LAPTOP')
  const entries = await api.db.select().from(auditLog).where(eq(auditLog.targetId, accessToken.id))
  expect(entries).toMatchObject([
    {
      ...{ action: 'token.created', targetType: 'personal_access_token', actorId: ada.id, client: 'extension' },
      after: { kind: 'computer', name: 'LAPTOP', expiresAt: null, authMethod: 'session' },
    },
  ])
  const told = await api.db.select().from(notifications).where(eq(notifications.userId, ada.id))
  const data = { tokenKind: 'computer', name: 'LAPTOP', client: 'extension' }
  expect(told).toContainEqual(expect.objectContaining({ kind: 'token.created', data: expect.objectContaining(data) }))
  expect(JSON.stringify([entries, told])).not.toContain(token)
  const list = (await ada.call('GET', '/notifications')).json()
  expect(list.notifications[0].data).toMatchObject({ tokenKind: 'computer', expiresAt: null })
})

it('ends when the person removes the computer', async () => {
  const ada = await person()
  const [lost, kept] = [await signIn(ada, 'Lost'), await signIn(ada, 'Kept')]
  expect((await ada.call('DELETE', `/tokens/${lost.accessToken.id}`)).statusCode).toBe(204)
  expect((await meWith(lost.token)).statusCode).toBe(401)
  expect((await meWith(kept.token)).statusCode).toBe(200)
})

it('ends with the account, also for a code that was not used yet', async () => {
  const ada = await person()
  const { token } = await signIn(ada)
  const { verifier, challenge } = newWindow()
  const code = await allow(ada, challenge)
  await api.db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, ada.id))
  expect((await meWith(token)).statusCode).toBe(401)
  expect((await exchange({ code, verifier })).statusCode).toBe(400)
})

it('refuses an address that tries many codes', async () => {
  const from = '192.0.2.9'
  const guess = () => exchange({ code: newWindow().verifier, verifier: newWindow().verifier }, from)
  // Together, because the limit gives calls back with time.
  for (let round = 0; round < 3; round++) await Promise.all(Array.from({ length: FAILURE_LIMIT.max }, guess))
  expect((await guess()).statusCode).toBe(429)
})
