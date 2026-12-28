// The notifications of a person about their own account (#135).
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { createAccessToken } from '../auth/tokens.js'
import { notifications, personalAccessTokens } from '../db/schema.js'

type Api = Awaited<ReturnType<typeof openTestApi>>
type Person = Awaited<ReturnType<Api['person']>>

let api: Api
let ada: Person
let bob: Person

beforeAll(async () => {
  api = await openTestApi()
})
afterAll(async () => {
  await api?.close()
})
beforeEach(async () => {
  await api.reset()
  ada = await api.person(null)
  bob = await api.person(null)
  // Each test person got a token, and so a notification: start without them.
  await api.db.delete(notifications)
})

const list = async (person: Person) => {
  const response = await person.call('GET', '/notifications')
  expect(response.statusCode).toBe(200)
  return response.json() as {
    notifications: { id: string; kind: string; data: object; readAt: string | null }[]
    unread: number
  }
}

const newToken = (person: Person, name: string, client?: 'web' | 'extension') =>
  createAccessToken(
    api.db,
    {
      userId: person.id,
      orgId: person.caller.me.organization.id,
      authMethod: 'session',
      ...(client ? { client } : {}),
    },
    { name, expiresInDays: 30 },
  )

describe('a new access token', () => {
  it('tells its owner, with its name and hint, and never the token or its hash', async () => {
    const { token, accessToken } = await newToken(ada, 'Laptop', 'web')

    const { notifications: mine, unread } = await list(ada)
    expect(unread).toBe(1)
    expect(mine).toEqual([
      {
        id: expect.any(String),
        kind: 'token.created',
        data: { name: 'Laptop', hint: accessToken.hint, expiresAt: accessToken.expiresAt, client: 'web' },
        createdAt: expect.any(String),
        readAt: null,
      },
    ])
    const [row] = await api.db.select().from(personalAccessTokens).where(eq(personalAccessTokens.id, accessToken.id))
    const stored = JSON.stringify(await api.db.select().from(notifications))
    expect(stored).not.toContain(token)
    expect(stored).not.toContain(row!.tokenHash)
  })

  it('is told to its owner only', async () => {
    await newToken(ada, 'Laptop')
    expect(await list(bob)).toEqual({ notifications: [], unread: 0 })
  })
})

describe('marking notifications as seen', () => {
  it('marks every one up to the given one, and only the caller’s', async () => {
    await newToken(ada, 'One')
    await newToken(ada, 'Two')
    await newToken(ada, 'Three')
    await newToken(bob, 'Theirs')
    const [newest, middle] = (await list(ada)).notifications

    expect((await ada.call('POST', '/notifications/read', { upTo: middle!.id })).statusCode).toBe(204)
    const after = await list(ada)
    expect(after.unread).toBe(1)
    expect(after.notifications.map(({ readAt }) => readAt !== null)).toEqual([false, true, true])
    expect(after.notifications[0]!.id).toBe(newest!.id)
    expect((await list(bob)).unread).toBe(1)
  })

  it('refuses one that is not the caller’s, and a body without an id', async () => {
    await newToken(bob, 'Theirs')
    const [theirs] = (await list(bob)).notifications
    expect((await ada.call('POST', '/notifications/read', { upTo: theirs!.id })).statusCode).toBe(404)
    expect((await ada.call('POST', '/notifications/read', {})).statusCode).toBe(400)
    expect((await list(bob)).unread).toBe(1)
  })
})
