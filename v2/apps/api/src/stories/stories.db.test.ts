import {
  ApiErrorSchema,
  findTransition,
  STORY_STATUSES,
  StoryActivityPageSchema,
  StoryDetailsSchema,
  StoryListSchema,
  StorySchema,
  type ProjectRole,
  type Story,
  type StoryStatus,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { projects, stories } from '../db/schema.js'
import { assignStory, createStory, pickUpStory, transitionStory, updateStory } from './service.js'
import { openTestApi } from '../../../../tests/apiProject.js'

let api: Awaited<ReturnType<typeof openTestApi>>
let projectId: string
type Person = Awaited<ReturnType<typeof api.person>>
let lead: Person
let developer: Person
let viewer: Person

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
})

const STORIES = '/projects/DEMO/stories'

async function add(input: object = {}): Promise<Story> {
  const response = await lead.call('POST', STORIES, { title: 'Login', ...input })
  expect(response.statusCode).toBe(201)
  return StorySchema.parse(response.json())
}

/** Puts a story straight into a state, without the rules. */
async function force(story: Story, values: { status?: StoryStatus; assigneeId?: string | null }) {
  await api.db.update(stories).set(values).where(eq(stories.id, story.id))
}

const read = async (number: number) =>
  StoryDetailsSchema.parse((await lead.call('GET', `${STORIES}/${number}`)).json()).story

const refusal = (response: { statusCode: number; json: () => unknown }) => [
  response.statusCode,
  ApiErrorSchema.parse(response.json()).error,
]

describe('create and read', () => {
  it('numbers stories, fills in defaults and records the creation', async () => {
    const first = await add({ acceptanceCriteria: ['Works'], labels: ['Needs Migration'] })
    expect(first).toMatchObject({
      key: 'DEMO-1',
      status: 'draft',
      priority: 'medium',
      version: 1,
      assignee: null,
      labels: ['needs-migration'],
      acceptanceCriteria: [{ text: 'Works', met: false }],
      createdBy: { id: lead.id },
    })
    const second = await add({ title: 'Logout', status: 'ready' })
    expect(second.number).toBe(2)
    expect(second.rank).toBeGreaterThan(first.rank)

    const list = StoryListSchema.parse((await viewer.call('GET', STORIES)).json())
    expect(list.stories.map(({ key }) => key)).toEqual(['DEMO-1', 'DEMO-2'])
    expect((await api.audit()).at(-1)).toMatchObject({
      action: 'story.created',
      targetId: second.id,
      actorId: lead.id,
      after: { number: 2, title: 'Logout', authMethod: 'token' },
    })
    expect(await api.activity(first.id)).toMatchObject([{ kind: 'created', actorId: lead.id }])
    expect(api.events.at(-1)?.event).toMatchObject({ type: 'story.changed', storyNumber: 2, action: 'created' })
  })

  it('never uses a number again', async () => {
    const first = await add()
    await api.db.delete(stories).where(eq(stories.id, first.id))
    expect((await add()).number).toBe(2)
  })

  it('gives stories created at once their own numbers', async () => {
    const made = await Promise.all([add(), add(), add()])
    expect(made.map(({ number }) => number).sort()).toEqual([1, 2, 3])
  })

  it.each<[ProjectRole, number]>([
    ['owner', 201],
    ['lead', 201],
    ['developer', 403],
    ['viewer', 403],
  ])('lets a %s create: %i', async (role, status) => {
    const someone = await api.person(role, projectId)
    expect((await someone.call('POST', STORIES, { title: 'New' })).statusCode).toBe(status)
    const direct = createStory(api.db, someone.caller, 'DEMO', {
      title: 'Direct',
      description: '',
      acceptanceCriteria: [],
      status: 'draft',
      priority: 'medium',
      labels: [],
      dueDate: null,
    })
    if (status === 201) await expect(direct).resolves.toMatchObject({ title: 'Direct' })
    else await expect(direct).rejects.toMatchObject({ statusCode: 403 })
  })

  it('hides the project from someone who is not a member, and unknown stories', async () => {
    await add()
    const outsider = await api.person(null)
    for (const path of [STORIES, `${STORIES}/1`, `${STORIES}/1/activity`]) {
      expect(refusal(await outsider.call('GET', path))).toEqual([404, 'not_found'])
    }
    expect((await outsider.call('POST', `${STORIES}/1/pickup`)).statusCode).toBe(404)
    for (const number of ['2', '0', 'abc', '99999999999']) {
      expect((await lead.call('GET', `${STORIES}/${number}`)).statusCode).toBe(404)
    }
  })

  it('refuses bad input', async () => {
    for (const payload of [{}, { title: '' }, { title: 'A', status: 'done' }, { title: 'A', number: 7 }]) {
      expect(refusal(await lead.call('POST', STORIES, payload))).toEqual([400, 'invalid_request'])
    }
  })
})

describe('update', () => {
  it('changes what is sent and keeps free text out of the audit log', async () => {
    const story = await add()
    const response = await lead.call('PATCH', `${STORIES}/1`, {
      version: 1,
      title: 'Sign in',
      description: 'Secret plans',
      isBlocked: true,
      blockedReason: 'Waiting',
    })
    expect(StorySchema.parse(response.json())).toMatchObject({ title: 'Sign in', isBlocked: true, version: 2 })
    const entry = (await api.audit()).at(-1)!
    expect(entry).toMatchObject({ action: 'story.updated', before: { title: 'Login' }, after: { title: 'Sign in' } })
    expect(JSON.stringify([entry.before, entry.after])).not.toMatch(/Secret plans|Waiting/)
    expect((await api.activity(story.id)).map(({ kind }) => kind)).toEqual(['created', 'blocked', 'updated'])

    const unblocked = await lead.call('PATCH', `${STORIES}/1`, { version: 2, isBlocked: false })
    expect(unblocked.json()).toMatchObject({ isBlocked: false, blockedReason: null })
  })

  it('refuses an older version, and records nothing when nothing changes', async () => {
    await add()
    await lead.call('PATCH', `${STORIES}/1`, { version: 1, title: 'Sign in' })
    const stale = await lead.call('PATCH', `${STORIES}/1`, { version: 1, title: 'Other' })
    expect(refusal(stale)).toEqual([409, 'version_conflict'])

    const before = await api.audit()
    const same = await lead.call('PATCH', `${STORIES}/1`, { version: 2, title: 'Sign in' })
    expect(same.json()).toMatchObject({ version: 2 })
    expect(await api.audit()).toHaveLength(before.length)
  })

  it('refuses a reason on a story that is not blocked, and criteria that share an id', async () => {
    await add()
    const criterion = { id: 'a', text: 'Works', met: false }
    for (const change of [{ blockedReason: 'Why' }, { acceptanceCriteria: [criterion, criterion] }]) {
      const response = await lead.call('PATCH', `${STORIES}/1`, { version: 1, ...change })
      expect(refusal(response)).toEqual([400, 'invalid_request'])
    }
  })

  it('lets an assigned developer report progress, but not redefine the story', async () => {
    const story = await add({ acceptanceCriteria: ['Works'], status: 'ready' })
    const denied = await developer.call('PATCH', `${STORIES}/1`, { version: 1, description: 'Mine' })
    expect(denied.statusCode).toBe(403)
    await force(story, { assigneeId: developer.id, status: 'in_progress' })

    const [criterion] = story.acceptanceCriteria
    for (const change of [
      { title: 'Other' },
      { priority: 'high' },
      { dueDate: '2027-01-01' },
      { acceptanceCriteria: [{ ...criterion, text: 'Easier' }] },
      { acceptanceCriteria: [] },
    ]) {
      const response = await developer.call('PATCH', `${STORIES}/1`, { version: 1, ...change })
      expect(response.statusCode).toBe(403)
    }
    const allowed = await developer.call('PATCH', `${STORIES}/1`, {
      version: 1,
      // Sending a value as it is does not count as changing it.
      title: 'Login',
      description: 'Done it',
      labels: ['ui'],
      acceptanceCriteria: [{ ...criterion, met: true }],
    })
    expect(allowed.json()).toMatchObject({ description: 'Done it', acceptanceCriteria: [{ met: true }] })
    await expect(updateStory(api.db, viewer.caller, 'DEMO', '1', { version: 2, title: 'No' })).rejects.toMatchObject({
      statusCode: 403,
    })
  })
})

describe('transitions', () => {
  const moves = STORY_STATUSES.flatMap((from) => STORY_STATUSES.map((to) => [from, to] as const))

  it.each(moves)('from %s to %s', async (from, to) => {
    const story = await add()
    await force(story, { status: from })
    const response = await lead.call('POST', `${STORIES}/1/transition`, { version: 1, to })
    if (findTransition(from, to)) {
      expect(response.json()).toMatchObject({ status: to, version: 2 })
      expect((await api.audit()).at(-1)).toMatchObject({ action: 'story.status_changed', after: { status: to } })
    } else {
      expect(refusal(response)).toEqual([409, 'illegal_transition'])
      expect(await read(1)).toMatchObject({ status: from, version: 1 })
    }
  })

  it('lets a developer make only the moves of an assignee, on their own story', async () => {
    const story = await add({ status: 'ready' })
    const move = (who: Person, to: StoryStatus, version: number) =>
      who.call('POST', `${STORIES}/1/transition`, { version, to })
    expect((await move(developer, 'in_progress', 1)).statusCode).toBe(403)
    await force(story, { assigneeId: developer.id })
    expect((await move(viewer, 'in_progress', 1)).statusCode).toBe(403)
    expect((await move(developer, 'draft', 1)).statusCode).toBe(403)
    expect((await move(developer, 'in_progress', 1)).statusCode).toBe(200)
    expect((await move(developer, 'in_review', 2)).statusCode).toBe(200)
    expect((await move(developer, 'done', 3)).statusCode).toBe(403)
    await expect(
      transitionStory(api.db, developer.caller, 'DEMO', '1', { version: 3, to: 'done' }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('frees a story when work on it stops', async () => {
    const story = await add()
    await force(story, { status: 'in_progress', assigneeId: developer.id })
    const response = await developer.call('POST', `${STORIES}/1/transition`, { version: 1, to: 'ready' })
    expect(response.json()).toMatchObject({ status: 'ready', assignee: null })
    expect((await api.activity(story.id)).map(({ kind }) => kind)).toEqual(['created', 'status_changed', 'unassigned'])
  })
})

describe('assign and pick up', () => {
  const assign = (assigneeId: string | null, version: number, who = lead) =>
    who.call('POST', `${STORIES}/1/assign`, { version, assigneeId })

  it('starts a ready story on assignment and makes it ready again without one', async () => {
    await add({ status: 'ready' })
    expect((await assign(developer.id, 1)).json()).toMatchObject({
      status: 'in_progress',
      assignee: { id: developer.id },
    })
    expect((await assign(null, 2)).json()).toMatchObject({ status: 'ready', assignee: null, version: 3 })
    expect((await api.audit()).slice(-2).map(({ action }) => action)).toEqual(['story.assigned', 'story.unassigned'])
  })

  it('leaves a draft a draft, and changes nothing when the assignee stays', async () => {
    await add()
    expect((await assign(developer.id, 1)).json()).toMatchObject({ status: 'draft', version: 2 })
    expect((await assign(developer.id, 2)).json()).toMatchObject({ version: 2 })
  })

  it('assigns only members who work on stories', async () => {
    await add()
    const outsider = await api.person(null)
    for (const id of [viewer.id, outsider.id]) {
      expect(refusal(await assign(id, 1))).toEqual([400, 'invalid_request'])
    }
    expect((await assign(developer.id, 1, developer)).statusCode).toBe(403)
    await expect(
      assignStory(api.db, developer.caller, 'DEMO', '1', { version: 1, assigneeId: developer.id }),
    ).rejects.toMatchObject({ statusCode: 403 })
  })

  it('gives a ready story to the first who picks it up', async () => {
    await add({ status: 'ready' })
    const other = await api.person('developer', projectId)
    const responses = await Promise.all([developer, other].map((who) => who.call('POST', `${STORIES}/1/pickup`)))
    expect(responses.map(({ statusCode }) => statusCode).sort()).toEqual([200, 409])
    expect(await read(1)).toMatchObject({ status: 'in_progress', version: 2 })
  })

  it('picks up only ready stories, and not for a viewer', async () => {
    await add()
    expect(refusal(await developer.call('POST', `${STORIES}/1/pickup`))).toEqual([409, 'not_available'])
    await expect(pickUpStory(api.db, viewer.caller, 'DEMO', '1')).rejects.toMatchObject({ statusCode: 403 })
  })
})

describe('move on the board', () => {
  const move = (number: number, body: object, who = lead) => who.call('POST', `${STORIES}/${number}/move`, body)
  const order = async () =>
    StoryListSchema.parse((await lead.call('GET', STORIES)).json()).stories.map(({ number }) => number)

  it('reorders a column without changing versions', async () => {
    const [first, second] = [await add(), await add()]
    await add()
    expect((await move(3, { to: 'draft', afterId: first.id })).json()).toMatchObject({ version: 1 })
    expect(await order()).toEqual([1, 3, 2])
    await move(2, { to: 'draft', beforeId: first.id })
    expect(await order()).toEqual([2, 1, 3])
    expect((await api.activity(second.id)).map(({ kind }) => kind)).toEqual(['created', 'updated'])
  })

  it('keeps the order when the gap between two cards runs out', async () => {
    const first = await add()
    const second = await add()
    const third = await add()
    await api.db.update(stories).set({ rank: 1 }).where(eq(stories.id, first.id))
    await api.db
      .update(stories)
      .set({ rank: 1 + 1e-9 })
      .where(eq(stories.id, second.id))
    expect((await move(3, { to: 'draft', afterId: first.id })).statusCode).toBe(200)
    expect(await order()).toEqual([1, 3, 2])
    expect((await read(third.number)).version).toBe(1)
  })

  it('needs a card of that column to reorder', async () => {
    await add()
    const ready = await add({ status: 'ready' })
    expect(refusal(await move(1, { to: 'draft' }))).toEqual([400, 'invalid_request'])
    expect(refusal(await move(1, { to: 'draft', afterId: ready.id }))).toEqual([409, 'board_changed'])
    expect((await move(1, { to: 'draft', afterId: ready.id }, developer)).statusCode).toBe(403)
  })

  it('follows the rules of transitions and pick-up', async () => {
    await add({ status: 'ready' })
    expect(refusal(await move(1, { to: 'done' }))).toEqual([409, 'illegal_transition'])
    expect((await move(1, { to: 'draft' }, developer)).statusCode).toBe(403)
    expect((await move(1, { to: 'in_progress' }, developer)).json()).toMatchObject({
      status: 'in_progress',
      assignee: { id: developer.id },
    })
  })
})

describe('activity', () => {
  it('pages from the newest, naming who did it', async () => {
    await add()
    await lead.call('PATCH', `${STORIES}/1`, { version: 1, title: 'Sign in' })
    const page = async (query: string) =>
      StoryActivityPageSchema.parse((await viewer.call('GET', `${STORIES}/1/activity${query}`)).json())
    const newest = await page('?limit=1')
    expect(newest.entries.map(({ kind }) => kind)).toEqual(['updated'])
    expect(newest.actors).toEqual([{ id: lead.id, displayName: expect.any(String) }])
    const older = await page(`?limit=1&before=${newest.nextCursor}`)
    expect(older.entries.map(({ kind }) => kind)).toEqual(['created'])
    expect(older.nextCursor).toBeNull()
  })
})

it('refuses everything in an archived project', async () => {
  await add()
  await api.db.update(projects).set({ archivedAt: new Date() }).where(eq(projects.id, projectId))
  expect((await lead.call('GET', STORIES)).statusCode).toBe(404)
  expect((await lead.call('PATCH', `${STORIES}/1`, { version: 1, title: 'No' })).statusCode).toBe(404)
})
