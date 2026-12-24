import { BoardDetailsSchema, BoardSchema, StoryListSchema, type ProjectRole } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { projectMembers, projects } from '../db/schema.js'
import { updateBoard } from './board.js'
import { openTestApi } from '../../../../tests/apiProject.js'

let api: Awaited<ReturnType<typeof openTestApi>>
let projectId: string
type Person = Awaited<ReturnType<typeof api.person>>
let lead: Person

const BOARD = '/projects/DEMO/board'
const columns = [
  { status: 'ready', name: 'To do' },
  { status: 'done', name: 'Shipped' },
]

beforeAll(async () => {
  api = await openTestApi()
})
afterAll(() => api?.close())
beforeEach(async () => {
  await api.reset()
  projectId = (await api.addProject('DEMO')).id
  lead = await api.person('lead', projectId)
})

it('reads the board with its stories in order and their links', async () => {
  for (const title of ['One', 'Two']) await lead.call('POST', '/projects/DEMO/stories', { title })
  await lead.call('POST', '/projects/DEMO/stories/2/links', {
    provider: 'github',
    issueId: 'octocat/hello#1',
    url: 'https://github.com/octocat/hello/issues/1',
  })
  const details = BoardDetailsSchema.parse((await lead.call('GET', BOARD)).json())
  expect(details.board.columns).toHaveLength(5)
  expect(details.stories.map(({ title }) => title)).toEqual(['One', 'Two'])
  expect(details.links).toMatchObject([{ storyId: details.stories[1]!.id }])
})

it.each<[ProjectRole, number]>([
  ['owner', 200],
  ['lead', 200],
  ['developer', 403],
  ['viewer', 403],
])('lets a %s change the board: %i', async (role, status) => {
  const someone = await api.person(role, projectId)
  expect((await someone.call('GET', BOARD)).statusCode).toBe(200)
  expect((await someone.call('PATCH', BOARD, { columns })).statusCode).toBe(status)
  if (status === 403) {
    await expect(updateBoard(api.db, someone.caller, 'DEMO', { name: 'No' })).rejects.toMatchObject({
      statusCode: 403,
    })
  }
})

it('saves columns and a name, records it once and tells open clients', async () => {
  const response = await lead.call('PATCH', BOARD, { name: 'Delivery', columns })
  expect(BoardSchema.parse(response.json())).toMatchObject({ name: 'Delivery', columns })
  const count = (await api.audit()).length
  expect((await api.audit()).at(-1)).toMatchObject({
    action: 'board.updated',
    before: { name: 'Board' },
    after: { name: 'Delivery' },
  })
  expect(api.events.at(-1)?.event).toMatchObject({ type: 'project.changed', action: 'board.updated' })

  await lead.call('PATCH', BOARD, { columns })
  expect(await api.audit()).toHaveLength(count)
})

it('refuses columns that repeat a status, and no change at all', async () => {
  for (const payload of [{}, { columns: [] }, { columns: [columns[0], columns[0]] }, { isDefault: false }]) {
    expect((await lead.call('PATCH', BOARD, payload)).statusCode).toBe(400)
  }
})

it('lists my stories across the projects I can still see', async () => {
  const owner = await api.person(null, undefined, 'org_admin')
  const developer = await api.person('developer', projectId)
  const others = await Promise.all(['LEFT', 'OLD', 'TWO'].map((key) => api.addProject(key)))
  for (const project of others) await api.join(project.id, developer.id, 'developer')
  for (const key of ['TWO', 'DEMO', 'LEFT', 'OLD']) {
    await owner.call('POST', `/projects/${key}/stories`, { title: key, status: 'ready' })
    await developer.call('POST', `/projects/${key}/stories/1/pickup`)
  }
  await owner.call('POST', '/projects/DEMO/stories', { title: 'Nobody' })
  const mine = async () =>
    StoryListSchema.parse((await developer.call('GET', '/me/stories')).json()).stories.map(({ key }) => key)
  expect(await mine()).toEqual(['DEMO-1', 'LEFT-1', 'OLD-1', 'TWO-1'])

  await api.db.delete(projectMembers).where(eq(projectMembers.projectId, others[0]!.id))
  await api.db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, others[1]!.id))
  expect(await mine()).toEqual(['DEMO-1', 'TWO-1'])
})
