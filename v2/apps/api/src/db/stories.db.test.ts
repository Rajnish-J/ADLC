import { DEFAULT_BOARD_COLUMNS, STORY_PRIORITIES } from '@adlc/contracts'
import { asc, count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { STORY_DELIVERY } from './catalog.js'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import {
  organizations,
  projectBoards,
  projects,
  runs,
  stories,
  storyActivity,
  storyExternalLinks,
  storyTasks,
  users,
} from './schema.js'
import { createTestDatabase } from './testDatabase.js'

const TABLES = [stories, storyTasks, storyExternalLinks, storyActivity, projectBoards]
const ISSUE = {
  provider: 'github',
  issueId: 'octocat/hello#1',
  url: 'https://github.com/octocat/hello/issues/1',
} as const

let database: Awaited<ReturnType<typeof createTestDatabase>>
let ids: { project: string; otherProject: string; user: string; story: string; task: string }

const run = <T>(work: (db: Db) => Promise<T>) => withDb(database.url, work)
const violates = (constraint: string) => ({ cause: { constraint } })
const counts = (db: Db) =>
  Promise.all(TABLES.map(async (table) => (await db.select({ rows: count() }).from(table))[0]!.rows))

beforeAll(async () => {
  database = await createTestDatabase()
  await run(runMigrations)
})
afterAll(() => database?.drop())

// Every test starts with two projects. The first has a board, and a story with a task, an issue, an activity and a run.
beforeEach(async () => {
  await run(async (db) => {
    await db.delete(projects)
    await db.delete(users)
    await db.delete(organizations)
    const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
    const orgId = org!.id
    const [project, otherProject] = await db
      .insert(projects)
      .values([
        { orgId, key: 'ONE', name: 'One' },
        { orgId, key: 'TWO', name: 'Two' },
      ])
      .returning()
    const [user] = await db.insert(users).values({ orgId, email: 'ada@example.com', displayName: 'Ada' }).returning()
    const projectId = project!.id
    const people = { assigneeId: user!.id, createdById: user!.id }
    const [story] = await db
      .insert(stories)
      .values({ ...people, projectId, number: 1, title: 'Login' })
      .returning()
    const storyId = story!.id
    const [task] = await db
      .insert(storyTasks)
      .values({ ...people, storyId, number: 1, title: 'Form' })
      .returning()
    await db.insert(storyExternalLinks).values({ storyId, ...ISSUE })
    await db.insert(storyActivity).values({ storyId, kind: 'created', actorId: user!.id })
    await db
      .insert(projectBoards)
      .values({ projectId, name: 'Board', isDefault: true, columns: [...DEFAULT_BOARD_COLUMNS] })
    await db.insert(runs).values({
      projectId,
      storyId,
      taskId: task!.id,
      workflowName: 'Delivery',
      specSnapshot: STORY_DELIVERY,
      driver: 'orchestrator',
      origin: 'web',
      status: 'completed',
    })
    ids = { project: projectId, otherProject: otherProject!.id, user: user!.id, story: storyId, task: task!.id }
  })
})

describe('stories', () => {
  it('have a number that is unique within the project', async () => {
    const add = (projectId: string) =>
      run((db) => db.insert(stories).values({ projectId, number: 1, title: 'Another' }))
    await add(ids.otherProject)
    await expect(add(ids.project)).rejects.toMatchObject(violates('stories_project_id_number_unique'))
  })

  it('sort by priority with the most urgent first', async () => {
    const rows = await run(async (db) => {
      await db.insert(stories).values(
        [...STORY_PRIORITIES].sort().map((priority, i) => ({
          projectId: ids.otherProject,
          number: i + 1,
          title: priority,
          priority,
        })),
      )
      return db.select().from(stories).where(eq(stories.projectId, ids.otherProject)).orderBy(asc(stories.priority))
    })
    expect(rows.map(({ priority }) => priority)).toEqual([...STORY_PRIORITIES])
  })

  it('have a reason only while they are blocked', async () => {
    const set = (isBlocked: boolean) => run((db) => db.update(stories).set({ isBlocked, blockedReason: 'Waiting' }))
    await set(true)
    await expect(set(false)).rejects.toMatchObject(violates('stories_reason_needs_block'))
  })

  it('stay when their people are deleted, with their tasks and activity', async () => {
    await run(async (db) => {
      await db.delete(users).where(eq(users.id, ids.user))
      expect(await db.select().from(stories)).toMatchObject([{ assigneeId: null, createdById: null }])
      expect(await db.select().from(storyTasks)).toMatchObject([{ assigneeId: null, createdById: null }])
      expect(await db.select().from(storyActivity)).toMatchObject([{ kind: 'created', actorId: null }])
    })
  })

  it('take their tasks, links and activity with them, but not their runs', async () => {
    await run(async (db) => {
      await db.delete(stories).where(eq(stories.id, ids.story))
      expect(await counts(db)).toEqual([0, 0, 0, 0, 1])
      expect(await db.select().from(runs)).toMatchObject([{ storyId: null, taskId: null, status: 'completed' }])
    })
  })

  it('are deleted with their project, like its boards', async () => {
    await run(async (db) => {
      expect(await counts(db)).toEqual([1, 1, 1, 1, 1])
      await db.delete(projects).where(eq(projects.id, ids.project))
      expect(await counts(db)).toEqual([0, 0, 0, 0, 0])
    })
  })
})

describe('tasks', () => {
  it('have a number that is unique within the story', async () => {
    await expect(
      run((db) => db.insert(storyTasks).values({ storyId: ids.story, number: 1, title: 'Another' })),
    ).rejects.toMatchObject(violates('story_tasks_story_id_number_unique'))
  })

  it('leave their runs on the story when they are deleted', async () => {
    await run(async (db) => {
      await db.delete(storyTasks).where(eq(storyTasks.id, ids.task))
      expect(await db.select().from(runs)).toMatchObject([{ storyId: ids.story, taskId: null }])
    })
  })
})

describe('issue links', () => {
  it('can be several per story, but each issue only once', async () => {
    const link = (issueId: string) =>
      run((db) => db.insert(storyExternalLinks).values({ storyId: ids.story, ...ISSUE, issueId }))
    await link('octocat/hello#2')
    await expect(link(ISSUE.issueId)).rejects.toMatchObject(
      violates('story_external_links_story_id_provider_issue_id_pk'),
    )
  })
})

describe('boards', () => {
  it('can be several per project, with one default', async () => {
    const add = (projectId: string, isDefault: boolean) =>
      run((db) =>
        db.insert(projectBoards).values({ projectId, name: 'More', isDefault, columns: [...DEFAULT_BOARD_COLUMNS] }),
      )
    await add(ids.project, false)
    await add(ids.project, false)
    await add(ids.otherProject, true)
    await expect(add(ids.project, true)).rejects.toMatchObject(violates('project_boards_one_default_per_project'))
  })
})
