import type { Me } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openDb, type Db } from '../db/client.js'
import { runMigrations } from '../db/migrate.js'
import { chatMessages, organizations, projectMembers, projects, users } from '../db/schema.js'
import { createTestDatabase } from '../db/testDatabase.js'
import {
  appendMessages,
  createSession,
  getSession,
  listMessages,
  listSessions,
  setMessageMetadata,
  updateSession,
} from './store.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let db: Db
let close: () => Promise<void>
let ada: Me
let bob: Me
let ids: { project: string; hidden: string }

beforeAll(async () => {
  database = await createTestDatabase()
  ;({ db, close } = openDb(database.url))
  await runMigrations(db)
})
afterAll(async () => {
  await close?.()
  await database?.drop()
})

beforeEach(async () => {
  await db.delete(projects)
  await db.delete(users)
  await db.delete(organizations)
  const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
  const person = async (name: string): Promise<Me> => {
    const [user] = await db
      .insert(users)
      .values({ orgId: org!.id, email: `${name}@example.com`, displayName: name })
      .returning()
    return {
      user: { id: user!.id, email: user!.email, displayName: name, avatarUrl: null, orgRole: user!.orgRole },
      organization: { id: org!.id, name: 'Test', slug: 'test' },
    } as Me
  }
  ada = await person('ada')
  bob = await person('bob')
  const [project, hidden] = await db
    .insert(projects)
    .values([
      { orgId: org!.id, key: 'ONE', name: 'One' },
      { orgId: org!.id, key: 'TWO', name: 'Two' },
    ])
    .returning()
  await db.insert(projectMembers).values({ projectId: project!.id, userId: ada.user.id, role: 'developer' })
  ids = { project: project!.id, hidden: hidden!.id }
})

const notFound = { statusCode: 404, code: 'not_found' }

describe('sessions', () => {
  it('are created, renamed, moved to a project and archived', async () => {
    const session = await createSession(db, ada)
    expect(session).toMatchObject({ title: 'New chat', assistant: 'default', projectId: null, archivedAt: null })

    const changed = await updateSession(db, ada, session.id, {
      title: 'Planning',
      assistant: 'stories',
      projectId: ids.project,
    })
    expect(changed).toMatchObject({ title: 'Planning', assistant: 'stories', projectId: ids.project })

    const archived = await updateSession(db, ada, session.id, { archived: true })
    expect(archived.archivedAt).not.toBeNull()
    expect(await listSessions(db, ada)).toEqual([])
    expect((await getSession(db, ada, session.id)).title).toBe('Planning')

    await updateSession(db, ada, session.id, { archived: false })
    expect(await listSessions(db, ada)).toHaveLength(1)
  })

  it('are listed with the last used first', async () => {
    const first = await createSession(db, ada, { title: 'First' })
    await createSession(db, ada, { title: 'Second' })
    await appendMessages(db, ada, first.id, [{ role: 'user', content: 'Hi' }])
    expect((await listSessions(db, ada)).map((session) => session.title)).toEqual(['First', 'Second'])
  })

  it('are private to the person who started them', async () => {
    const session = await createSession(db, ada)
    const [message] = await appendMessages(db, ada, session.id, [{ role: 'user', content: 'Secret' }])
    expect(await listSessions(db, bob)).toEqual([])
    await expect(getSession(db, bob, session.id)).rejects.toMatchObject(notFound)
    await expect(updateSession(db, bob, session.id, { title: 'Mine' })).rejects.toMatchObject(notFound)
    await expect(listMessages(db, bob, session.id)).rejects.toMatchObject(notFound)
    await expect(appendMessages(db, bob, session.id, [{ role: 'user', content: 'x' }])).rejects.toMatchObject(notFound)
    await expect(setMessageMetadata(db, bob, session.id, message!.id, {})).rejects.toMatchObject(notFound)
  })

  it('cannot be about a project the person may not see', async () => {
    await expect(createSession(db, ada, { projectId: ids.hidden })).rejects.toMatchObject(notFound)
    const session = await createSession(db, ada)
    await expect(updateSession(db, ada, session.id, { projectId: ids.hidden })).rejects.toMatchObject(notFound)
  })
})

describe('messages', () => {
  it('keep their order, tool calls and call ids', async () => {
    const session = await createSession(db, ada)
    const call = { id: 'call_1', name: 'search_memory', arguments: '{"q":"money"}' }
    await appendMessages(db, ada, session.id, [{ role: 'user', content: 'What about money?' }])
    await appendMessages(db, ada, session.id, [
      { role: 'assistant', content: '', toolCalls: [call] },
      { role: 'tool', content: '[]', toolCallId: 'call_1' },
    ])
    expect(await listMessages(db, ada, session.id)).toMatchObject([
      { seq: 1, role: 'user', toolCalls: [], toolCallId: null, metadata: null },
      { seq: 2, role: 'assistant', toolCalls: [call] },
      { seq: 3, role: 'tool', toolCallId: 'call_1' },
    ])
  })

  it('get their own position when two writers add at once', async () => {
    const session = await createSession(db, ada)
    await Promise.all(
      ['a', 'b', 'c', 'd'].map((content) => appendMessages(db, ada, session.id, [{ role: 'user', content }])),
    )
    expect((await listMessages(db, ada, session.id)).map((message) => message.seq)).toEqual([1, 2, 3, 4])
  })

  it('are added all or none', async () => {
    const session = await createSession(db, ada)
    const bad = [
      { role: 'user', content: 'ok' },
      { role: 'tool', content: 'no call id' },
    ] as never
    await expect(appendMessages(db, ada, session.id, bad)).rejects.toMatchObject({ statusCode: 400 })
    expect(await listMessages(db, ada, session.id)).toEqual([])
  })

  it('can have their metadata replaced', async () => {
    const session = await createSession(db, ada)
    const [message] = await appendMessages(db, ada, session.id, [
      { role: 'assistant', content: 'Approve?', metadata: { card: 'open' } },
    ])
    const changed = await setMessageMetadata(db, ada, session.id, message!.id, { card: 'approved' })
    expect(changed.metadata).toEqual({ card: 'approved' })
  })

  it('are deleted with their user', async () => {
    const session = await createSession(db, ada)
    await appendMessages(db, ada, session.id, [{ role: 'user', content: 'Hi' }])
    await db.delete(users).where(eq(users.id, ada.user.id))
    expect(await db.select().from(chatMessages)).toEqual([])
  })
})
