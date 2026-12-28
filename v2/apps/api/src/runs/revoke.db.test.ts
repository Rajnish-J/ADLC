// A person who loses access has their open runs cancelled (#134), against a stand-in for the orchestrator.
import { eq, inArray } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import { runs, users } from '../db/schema.js'
import { HttpError } from '../errors.js'
import type { OrchestratorClient } from '../orchestrator/client.js'
import { setOrgRole } from '../org/service.js'
import { removeMember, updateMember } from '../projects/service.js'
import { cancelRunsWithoutAccess } from './revoke.js'

type Api = Awaited<ReturnType<typeof openTestApi>>
type Person = Awaited<ReturnType<Api['person']>>
type RunStatus = (typeof runs.$inferInsert)['status']

let api: Api
let projectId: string
let otherProjectId: string
let people: Record<'owner' | 'developer' | 'colleague' | 'admin', Person>

/** What the stand-in was asked to cancel, and whether it is reachable. */
let asked: { userId: string; runId: string; reason: string }[]
let down: boolean

const orchestrator = {
  async runAction(userId: string, runId: string, action: string, body: { reason: string }) {
    if (action !== 'cancel') throw new Error(`Unexpected ${action}`)
    if (down) throw new HttpError(503, 'orchestrator_unavailable', 'Away.')
    asked.push({ userId, runId, reason: body.reason })
    await api.db.update(runs).set({ status: 'cancelled', error: body.reason }).where(eq(runs.id, runId))
  },
} as unknown as OrchestratorClient

async function addRun(projectId: string, userId: string, status: RunStatus = 'running') {
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      userId,
      status,
      workflowName: 'Delivery',
      specSnapshot: WORKFLOW_TEMPLATES[0]!,
      driver: 'orchestrator',
      origin: 'web',
    })
    .returning()
  return run!.id
}

const statusOf = async (ids: string[]) =>
  Object.fromEntries((await api.db.select().from(runs).where(inArray(runs.id, ids))).map((run) => [run.id, run.status]))

const cancelAudits = async () =>
  (await api.audit()).filter(({ action, after }) => action === 'run.cancelled' && after?.startedBy !== undefined)

beforeAll(async () => {
  api = await openTestApi()
})
afterAll(async () => {
  await api?.close()
})

beforeEach(async () => {
  await api.reset()
  asked = []
  down = false
  projectId = (await api.addProject('ONE')).id
  otherProjectId = (await api.addProject('TWO')).id
  people = {
    owner: await api.person('owner', projectId),
    developer: await api.person('developer', projectId),
    colleague: await api.person('developer', projectId),
    admin: await api.person(null, undefined, 'org_admin'),
  }
  await api.join(otherProjectId, people.developer.id, 'developer')
})

describe('a member who is removed', () => {
  it('has their open runs in that project cancelled, and only those', async () => {
    const mine = await addRun(projectId, people.developer.id)
    const waiting = await addRun(projectId, people.developer.id, 'awaiting_approval')
    const done = await addRun(projectId, people.developer.id, 'completed')
    const elsewhere = await addRun(otherProjectId, people.developer.id)
    const theirs = await addRun(projectId, people.colleague.id)
    const before = (await cancelAudits()).length

    await removeMember(api.db, people.owner.caller, 'ONE', people.developer.id, undefined, orchestrator)

    expect(await statusOf([mine, waiting, done, elsewhere, theirs])).toEqual({
      [mine]: 'cancelled',
      [waiting]: 'cancelled',
      [done]: 'completed',
      [elsewhere]: 'running',
      [theirs]: 'running',
    })
    expect(asked.map(({ userId }) => userId)).toEqual([people.owner.id, people.owner.id])
    expect(asked[0]!.reason).toMatch(/removed from the project/)
    const audits = (await cancelAudits()).slice(before)
    expect(audits.map(({ targetId }) => targetId).sort()).toEqual([mine, waiting].sort())
    expect(audits[0]).toMatchObject({
      actorId: people.owner.id,
      projectId,
      after: { reason: 'member_removed', startedBy: people.developer.id },
    })
  })

  it('is removed even when the orchestrator cannot be reached', async () => {
    const mine = await addRun(projectId, people.developer.id)
    down = true

    await removeMember(api.db, people.owner.caller, 'ONE', people.developer.id, undefined, orchestrator)

    expect((await api.db.select().from(runs).where(eq(runs.id, mine)))[0]!.status).toBe('running')
    const members = (await people.owner.call('GET', '/projects/ONE/members')).json() as {
      members: { user: { id: string } }[]
    }
    expect(members.members.map(({ user }) => user.id)).not.toContain(people.developer.id)
  })
})

describe('a change of project role', () => {
  it('to viewer cancels the open runs', async () => {
    const mine = await addRun(projectId, people.developer.id)
    await updateMember(
      api.db,
      people.owner.caller,
      'ONE',
      people.developer.id,
      { role: 'viewer' },
      undefined,
      orchestrator,
    )
    expect(await statusOf([mine])).toEqual({ [mine]: 'cancelled' })
    expect((await cancelAudits()).at(-1)).toMatchObject({ after: { reason: 'project_role_changed' } })
  })

  it('that still runs workflows cancels nothing', async () => {
    const mine = await addRun(projectId, people.developer.id)
    await updateMember(
      api.db,
      people.owner.caller,
      'ONE',
      people.developer.id,
      { role: 'lead' },
      undefined,
      orchestrator,
    )
    expect(await statusOf([mine])).toEqual({ [mine]: 'running' })
    expect(asked).toEqual([])
  })
})

describe('a change of organization role', () => {
  it('cancels the runs of a former admin only where they are not a member who may run them', async () => {
    const admin = people.admin
    const outside = await addRun(projectId, admin.id)
    await api.join(otherProjectId, admin.id, 'lead')
    const member = await addRun(otherProjectId, admin.id)
    // Someone has to stay an admin.
    const other = await api.person(null, undefined, 'org_admin')

    await setOrgRole(api.db, other.caller, admin.id, 'member', orchestrator)

    expect(await statusOf([outside, member])).toEqual({ [outside]: 'cancelled', [member]: 'running' })
    expect((await cancelAudits()).at(-1)).toMatchObject({ after: { reason: 'org_role_changed', startedBy: admin.id } })
  })
})

describe('losing access to the organization', () => {
  it('cancels every open run of the person', async () => {
    const runIds = [await addRun(projectId, people.developer.id), await addRun(otherProjectId, people.developer.id)]
    await api.db.update(users).set({ deletedAt: new Date() }).where(eq(users.id, people.developer.id))

    const cancelled = await cancelRunsWithoutAccess(
      { db: api.db, orchestrator },
      people.admin.caller,
      people.developer.id,
      'account_deleted',
    )

    expect(cancelled.sort()).toEqual([...runIds].sort())
    expect(Object.values(await statusOf(runIds))).toEqual(['cancelled', 'cancelled'])
  })

  it('does nothing without an orchestrator', async () => {
    const mine = await addRun(projectId, people.developer.id)
    await removeMember(api.db, people.owner.caller, 'ONE', people.developer.id)
    expect(await statusOf([mine])).toEqual({ [mine]: 'running' })
  })
})
