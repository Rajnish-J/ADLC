// Removes what the browser tests leave in the database. They run against the development database, so this only takes
// what is certain to come from a test: the names and keys hold the time they were made, in base 36.
import { and, eq, inArray, isNotNull } from 'drizzle-orm'
import type { Db } from '../apps/api/src/db/client.js'
import { chatSessions, notifications, personalAccessTokens, projects } from '../apps/api/src/db/schema.js'

/** The first word of the names that the tests give their projects. A new test adds its own. */
export const TEST_PROJECTS = [
  'Catalog',
  'Chat',
  'Code',
  'Context',
  'Debug',
  'Environments',
  'Live',
  'Look',
  'Members',
  'Policies',
  'Policy',
  'Probe',
  'Quality',
  'Recordings',
  'Rules',
  'Runs',
  'Settings',
  'Smoke',
  'Stories',
  'Story',
  'Workbench',
]
const PROJECT_NAME = new RegExp(`^(?:${TEST_PROJECTS.join('|')}) ([A-Z]?)([0-9A-Z]{8})$`)
const TOKEN_NAME = /^(?:Smoke|Notified|Computer) [A-Z]?([0-9A-Za-z]{8})$/
const HOUR_MS = 60 * 60_000

/** Whether the id is the time the row was made. An hour covers clocks that differ and slow tests. */
const isTimeOf = (id: string, createdAt: Date) => Math.abs(parseInt(id, 36) - createdAt.getTime()) < HOUR_MS

export function isTestProject({ key, name, createdAt }: { key: string; name: string; createdAt: Date }): boolean {
  const [, letter, id] = PROJECT_NAME.exec(name) ?? []
  if (!id || !isTimeOf(id, createdAt)) return false
  return letter ? key === letter + id : /^[A-Z]$/.test(key.slice(0, 1)) && key.slice(1) === id
}

export function isTestToken({ name, createdAt }: { name: string; createdAt: Date }): boolean {
  const id = TOKEN_NAME.exec(name)?.[1]
  return id !== undefined && isTimeOf(id, createdAt)
}

export interface TestLeftovers {
  projects: { id: string; key: string; name: string }[]
  /** Projects that are kept, by key. */
  kept: string[]
  chats: number
  tokens: { id: string; name: string }[]
  /** What the bell says about those tokens. */
  notifications: number
}

/** Lists what the tests left. With `remove` it is deleted too, for good. The audit log cannot be deleted. */
export async function testLeftovers(db: Db, { remove = false } = {}): Promise<TestLeftovers> {
  return db.transaction(async (tx) => {
    const all = await tx.select().from(projects).orderBy(projects.createdAt)
    const found = all.filter(isTestProject).map(({ id, key, name }) => ({ id, key, name }))
    const ids = found.map(({ id }) => id)
    const ofTests = and(isNotNull(chatSessions.projectId), inArray(chatSessions.projectId, ids))
    const chats = ids.length > 0 ? await tx.select({ id: chatSessions.id }).from(chatSessions).where(ofTests) : []
    const tokens = (await tx.select().from(personalAccessTokens))
      .filter(isTestToken)
      .map(({ id, name }) => ({ id, name }))
    const notices = (await tx.select().from(notifications).where(eq(notifications.kind, 'token.created')))
      .filter(({ data, createdAt }) => isTestToken({ name: String(data.name), createdAt }))
      .map(({ id }) => id)
    if (remove) {
      // Before the projects: deleting a project would only clear the link.
      if (ids.length > 0) await tx.delete(chatSessions).where(ofTests)
      // Stories, runs, workflows, boards and memory go with their project.
      for (const { id } of found) await tx.delete(projects).where(eq(projects.id, id))
      for (const { id } of tokens) await tx.delete(personalAccessTokens).where(eq(personalAccessTokens.id, id))
      if (notices.length > 0) await tx.delete(notifications).where(inArray(notifications.id, notices))
    }
    const kept = all.filter(({ id }) => !ids.includes(id)).map(({ key }) => key)
    return { projects: found, kept, chats: chats.length, tokens, notifications: notices.length }
  })
}
