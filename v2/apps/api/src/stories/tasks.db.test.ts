import { ApiErrorSchema, MyTaskListSchema, StoryDetailsSchema, StoryTaskSchema, TaskListSchema } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { projectMembers, projects, stories } from '../db/schema.js'
import { createTask, deleteTask } from './tasks.js'
import { openTestApi } from '../../../../tests/apiProject.js'

let api: Awaited<ReturnType<typeof openTestApi>>
let projectId: string
let storyId: string
type Person = Awaited<ReturnType<typeof api.person>>
let lead: Person
let developer: Person
let viewer: Person

const STORY = '/projects/DEMO/stories/1'
const TASKS = `${STORY}/tasks`
const LINKS = `${STORY}/links`
const ISSUE = { provider: 'github', issueId: 'octocat/hello#1', url: 'https://github.com/octocat/hello/issues/1' }

beforeAll(async () => {
  api = await openTestApi()
})
afterAll(() => api?.close())
beforeEach(async () => {
  await api.reset()
  projectId = (await api.addProject('DEMO')).id
  lead = await api.person('lead', projectId)
  developer = await api.person('developer', projectId)
  viewer = await api.person('viewer', projectId)
  storyId = (await lead.call('POST', '/projects/DEMO/stories', { title: 'Login' })).json().id
})

const add = async (input: object = {}) => {
  const response = await lead.call('POST', TASKS, { title: 'Form', ...input })
  expect(response.statusCode).toBe(201)
  return StoryTaskSchema.parse(response.json())
}
const list = async () => TaskListSchema.parse((await viewer.call('GET', TASKS)).json()).tasks
const assignStoryTo = (userId: string) =>
  api.db.update(stories).set({ assigneeId: userId }).where(eq(stories.id, storyId))

it('creates, lists, changes and deletes tasks, and never uses a number again', async () => {
  const first = await add({ assigneeId: developer.id, issue: ISSUE })
  expect(first).toMatchObject({ number: 1, status: 'todo', assignee: { id: developer.id }, issue: ISSUE })
  const second = await add({ title: 'Tests' })
  expect(second.rank).toBeGreaterThan(first.rank)

  const changed = await lead.call('PATCH', `${TASKS}/1`, { version: 1, status: 'done', rank: second.rank + 1 })
  expect(changed.json()).toMatchObject({ status: 'done', version: 2 })
  expect((await list()).map(({ number }) => number)).toEqual([2, 1])

  expect((await lead.call('DELETE', `${TASKS}/2`)).statusCode).toBe(204)
  expect((await add()).number).toBe(3)

  expect((await api.activity(storyId)).map(({ kind }) => kind)).toEqual([
    'created',
    'task_added',
    'task_added',
    'task_updated',
    'task_removed',
    'task_added',
  ])
  expect((await api.audit()).map(({ action }) => action).slice(-3)).toEqual([
    'task.updated',
    'task.deleted',
    'task.created',
  ])
  expect(api.events.at(-1)?.event).toMatchObject({ type: 'story.changed', action: 'task.created' })
})

it('refuses an older version, and records nothing when nothing changes', async () => {
  await add()
  const before = (await api.audit()).length
  expect((await lead.call('PATCH', `${TASKS}/1`, { version: 1, title: 'Form' })).json()).toMatchObject({ version: 1 })
  expect(await api.audit()).toHaveLength(before)
  const stale = await lead.call('PATCH', `${TASKS}/1`, { version: 2, title: 'Other' })
  expect([stale.statusCode, ApiErrorSchema.parse(stale.json()).error]).toEqual([409, 'version_conflict'])
})

it('assigns only members of the project', async () => {
  await add()
  const outsider = await api.person(null)
  expect((await lead.call('POST', TASKS, { title: 'No', assigneeId: outsider.id })).statusCode).toBe(400)
  expect((await lead.call('PATCH', `${TASKS}/1`, { version: 1, assigneeId: outsider.id })).statusCode).toBe(400)
})

it('lets a developer work on the tasks of their own story only', async () => {
  await add()
  const writes = () =>
    Promise.all([
      developer.call('POST', TASKS, { title: 'Mine' }),
      developer.call('PATCH', `${TASKS}/1`, { version: 1, status: 'done' }),
    ])
  expect((await writes()).map(({ statusCode }) => statusCode)).toEqual([403, 403])
  expect((await developer.call('DELETE', `${TASKS}/1`)).statusCode).toBe(403)
  await assignStoryTo(developer.id)
  expect((await writes()).map(({ statusCode }) => statusCode)).toEqual([201, 200])

  const task = { title: 'No', description: '', assigneeId: null, issue: null }
  await expect(createTask(api.db, viewer.caller, 'DEMO', '1', task)).rejects.toMatchObject({ statusCode: 403 })
  await expect(deleteTask(api.db, viewer.caller, 'DEMO', '1', '1')).rejects.toMatchObject({ statusCode: 403 })
})

it('finds no task that is not there', async () => {
  for (const number of ['1', 'abc']) {
    expect((await lead.call('DELETE', `${TASKS}/${number}`)).statusCode).toBe(404)
  }
})

it('links issues to a story once each, and unlinks them', async () => {
  expect((await viewer.call('POST', LINKS, ISSUE)).statusCode).toBe(403)
  expect((await lead.call('POST', LINKS, ISSUE)).statusCode).toBe(201)
  expect((await lead.call('POST', LINKS, ISSUE)).statusCode).toBe(409)
  expect((await lead.call('POST', LINKS, { ...ISSUE, url: 'http://example.com' })).statusCode).toBe(400)

  const read = async () => StoryDetailsSchema.parse((await viewer.call('GET', STORY)).json()).links
  expect(await read()).toMatchObject([{ issueId: ISSUE.issueId, title: null, state: null }])

  const query = `?provider=github&issueId=${encodeURIComponent(ISSUE.issueId)}`
  expect((await viewer.call('DELETE', LINKS + query)).statusCode).toBe(403)
  expect((await lead.call('DELETE', LINKS + query)).statusCode).toBe(204)
  expect((await lead.call('DELETE', LINKS + query)).statusCode).toBe(404)
  expect(await read()).toEqual([])
  expect((await api.activity(storyId)).map(({ kind }) => kind)).toEqual(['created', 'link_added', 'link_removed'])
})

it('lists my tasks across the projects I can still see', async () => {
  const admin = await api.person(null, undefined, 'org_admin')
  const others = await Promise.all(['LEFT', 'OLD', 'TWO'].map((key) => api.addProject(key)))
  for (const project of others) await api.join(project.id, developer.id, 'developer')
  // One after the other, so that nothing is in order by chance.
  for (const [key, titles] of [
    ['TWO', ['Two']],
    ['DEMO', ['First', 'Second']],
    ['LEFT', ['Left']],
    ['OLD', ['Old']],
  ] as const) {
    if (key !== 'DEMO') await admin.call('POST', `/projects/${key}/stories`, { title: 'Story' })
    for (const title of titles) {
      const task = { title, assigneeId: developer.id }
      expect((await admin.call('POST', `/projects/${key}/stories/1/tasks`, task)).statusCode).toBe(201)
    }
  }
  await add({ title: 'Nobody' })
  await add({ title: 'Of the lead', assigneeId: lead.id })
  const mine = async () => MyTaskListSchema.parse((await developer.call('GET', '/me/tasks')).json()).tasks
  const titles = async () => (await mine()).map(({ title }) => title)
  expect(await titles()).toEqual(['First', 'Second', 'Left', 'Old', 'Two'])
  expect((await mine())[0]).toMatchObject({
    projectKey: 'DEMO',
    storyKey: 'DEMO-1',
    storyNumber: 1,
    storyTitle: 'Login',
    assignee: { id: developer.id },
  })

  const second = (await mine())[1]!
  const moved = await lead.call('PATCH', `${TASKS}/1`, { version: 1, rank: second.rank + 1 })
  expect(moved.statusCode).toBe(200)
  expect((await titles()).slice(0, 2)).toEqual(['Second', 'First'])

  await api.db.delete(projectMembers).where(eq(projectMembers.projectId, others[0]!.id))
  await api.db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, others[1]!.id))
  expect(await titles()).toEqual(['Second', 'First', 'Two'])
  expect((await api.app.inject({ url: '/api/v1/me/tasks' })).statusCode).toBe(401)
})
