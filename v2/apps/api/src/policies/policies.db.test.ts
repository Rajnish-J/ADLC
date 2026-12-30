import { randomUUID } from 'node:crypto'
import {
  ApiErrorSchema,
  DEFAULT_PROJECT_RULES,
  GuidelinesOverviewSchema,
  PolicyExceptionListSchema,
  PolicyExceptionSchema,
  PolicyOverviewSchema,
  SECRETS_RULE,
  type PolicyRule,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { policyExceptions } from '../db/schema.js'

const RULES = '/projects/DEMO/policies'
const TEXT = '/projects/DEMO/guidelines'
const EXCEPTIONS = `${RULES}/exceptions`

let api: Awaited<ReturnType<typeof openTestApi>>
type Person = Awaited<ReturnType<typeof api.person>>
let lead: Person
let developer: Person
let viewer: Person
let outsider: Person
let projectId: string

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
  outsider = await api.person(null)
})

const protects = (paths = ['db/'], values: Partial<PolicyRule> = {}) =>
  ({ id: randomUUID(), kind: 'protected_paths', effect: 'block', paths, ...values }) as PolicyRule
const overview = async (who: Person) => PolicyOverviewSchema.parse((await who.call('GET', RULES)).json())
const put = (who: Person, path: string, body: object) => who.call('PUT', path, body)
const code = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error
/** What was noted about the project. The log keeps what earlier tests did, and signing in is noted too. */
const audited = async () => (await api.audit()).filter((entry) => entry.projectId === projectId)
const newest = async () => (await api.audit()).at(-1)!

it('gives every project its rules from the start, old or new', async () => {
  const empty = { rules: [], version: 0, updatedAt: null }
  expect(await overview(viewer)).toEqual({
    platform: [SECRETS_RULE],
    project: { rules: DEFAULT_PROJECT_RULES, version: 0, updatedAt: null },
    mine: empty,
    overruled: [],
  })
  const none = { text: '', version: 0, updatedAt: null }
  expect((await viewer.call('GET', TEXT)).json()).toEqual({ project: none, mine: none })
})

it('lets those who lead set the rules of the project, and everybody who can run something their own', async () => {
  for (const path of [RULES, TEXT]) {
    const body = path === RULES ? { rules: [], version: 0 } : { text: 'Small steps', version: 0 }
    expect((await put(outsider, path, body)).statusCode, path).toBe(404)
    expect((await outsider.call('GET', path)).statusCode, path).toBe(404)
    expect((await put(developer, path, body)).statusCode, path).toBe(403)
    expect((await put(viewer, path, body)).statusCode, path).toBe(403)
    expect((await put(viewer, `${path}/mine`, body)).statusCode, path).toBe(403)
    expect((await put(developer, `${path}/mine`, body)).statusCode, path).toBe(200)
    expect((await put(lead, path, body)).statusCode, path).toBe(200)
  }
  expect((await audited()).map(({ action, actorId }) => [action, actorId])).toEqual([
    ['policy.personal.updated', developer.id],
    ['policy.updated', lead.id],
    ['guidelines.personal.updated', developer.id],
    ['guidelines.updated', lead.id],
  ])
})

it('keeps the rules of each person apart, and says which have no effect', async () => {
  const [theirs, own] = [protects(), protects(['db/seeds/', 'web/'], { effect: 'approval' })]
  await put(lead, RULES, { rules: [theirs], version: 0 })
  const saved = PolicyOverviewSchema.parse((await put(developer, `${RULES}/mine`, { rules: [own], version: 0 })).json())
  expect(saved).toMatchObject({ project: { rules: [theirs], version: 1 }, mine: { rules: [own], version: 1 } })
  expect(saved.overruled).toMatchObject([{ ruleId: own.id, values: ['db/seeds/'], isWhole: false }])
  expect((await overview(lead)).mine.rules).toEqual([])
})

it('does not overwrite what somebody else changed', async () => {
  const first = protects()
  expect((await put(lead, RULES, { rules: [first], version: 0 })).statusCode).toBe(200)
  const late = await put(lead, RULES, { rules: [], version: 0 })
  expect([late.statusCode, code(late)]).toEqual([409, 'version_conflict'])
  const [one, two] = await Promise.all([1, 2].map(() => put(lead, RULES, { rules: [], version: 1 })))
  expect([one!.statusCode, two!.statusCode].sort()).toEqual([200, 409])
  expect((await overview(lead)).project).toMatchObject({ rules: [], version: 2 })
  await put(lead, TEXT, { text: 'One', version: 0 })
  expect((await put(lead, TEXT, { text: 'Two', version: 0 })).statusCode).toBe(409)
})

it('has no way around the rule about secrets or a rule of the project', async () => {
  const theirs = protects()
  await put(lead, RULES, { rules: [theirs], version: 0 })
  const note = { ...theirs, effect: 'note' }
  for (const [path, rules, version] of [
    [RULES, [{ ...SECRETS_RULE, effect: 'note' }], 1],
    [RULES, [protects(['db/'], { id: SECRETS_RULE.id })], 1],
    [`${RULES}/mine`, [note], 0],
    [`${RULES}/mine`, [protects(['db/'], { id: SECRETS_RULE.id })], 0],
    [RULES, [protects(['../other'])], 1],
    [RULES, [theirs, theirs], 1],
  ] as const) {
    const who = path === RULES ? lead : developer
    expect((await put(who, path, { rules, version })).statusCode, JSON.stringify(rules)).toBe(400)
  }
})

it('records what changed of the rules, and no text that people typed', async () => {
  const [kept, gone] = [protects(), protects(['web/'])]
  await put(lead, RULES, { rules: [kept, gone], version: 0 })
  const added = protects(['api/'])
  await put(lead, RULES, { rules: [kept, added], version: 1 })
  expect(await newest()).toMatchObject({
    before: { version: 1, rules: [gone] },
    after: { version: 2, rules: [added] },
  })
  await put(lead, TEXT, { text: '  password hunter2 ', version: 0 })
  expect((await newest()).after).toMatchObject({ version: 1, length: 16 })
  await lead.call('POST', EXCEPTIONS, { ruleId: kept.id, path: 'db/1.sql', reason: 'hunter2 agreed', days: 3 })
  expect(JSON.stringify(await api.audit())).not.toContain('hunter2')
  const { project } = GuidelinesOverviewSchema.parse((await viewer.call('GET', TEXT)).json())
  expect(project.text).toBe('password hunter2')
  expect(api.events.map(({ event }) => 'action' in event && event.action)).toEqual([
    'policies',
    'policies',
    'guidelines',
    'policies',
  ])
})

it('makes an exception for one place, with a reason and an end, that a lead can end early', async () => {
  const rule = protects()
  await put(lead, RULES, { rules: [rule], version: 0 })
  const input = { ruleId: rule.id, path: 'db/1.sql', reason: 'Agreed in the review', days: 7 }
  for (const who of [developer, viewer]) expect((await who.call('POST', EXCEPTIONS, input)).statusCode).toBe(403)
  expect((await outsider.call('GET', EXCEPTIONS)).statusCode).toBe(404)

  const response = await lead.call('POST', EXCEPTIONS, input)
  expect(response.statusCode).toBe(201)
  const made = PolicyExceptionSchema.parse(response.json())
  expect(made).toMatchObject({ kind: 'protected_paths', path: 'db/1.sql', createdBy: { id: lead.id }, endedAt: null })
  expect(Date.parse(made.expiresAt) - Date.parse(made.createdAt)).toBe(7 * 86_400_000)

  const path = `${EXCEPTIONS}/${made.id}`
  expect((await developer.call('DELETE', path)).statusCode).toBe(403)
  for (let time = 0; time < 2; time++) expect((await lead.call('DELETE', path)).statusCode).toBe(204)
  const { exceptions } = PolicyExceptionListSchema.parse((await viewer.call('GET', EXCEPTIONS)).json())
  expect(exceptions).toMatchObject([{ id: made.id, endedAt: expect.any(String) }])
  const actions = (await audited()).map(({ action }) => action)
  expect(actions).toEqual(['policy.updated', 'policy.exception.added', 'policy.exception.ended'])
  const [row] = await api.db.select().from(policyExceptions).where(eq(policyExceptions.id, made.id))
  expect(row!.endedBy).toBe(lead.id)
})

it('refuses an exception that is not for one place of a rule of the project', async () => {
  const size: PolicyRule = { id: randomUUID(), kind: 'size', effect: 'block', maxFiles: 5 }
  await put(lead, RULES, { rules: [size], version: 0 })
  const own = protects()
  await put(lead, `${RULES}/mine`, { rules: [own], version: 0 })
  const add = async (values: object) =>
    (await lead.call('POST', EXCEPTIONS, { path: 'a.ts', reason: 'Agreed', days: 1, ...values })).statusCode
  expect(await add({ ruleId: size.id })).toBe(400)
  expect(await add({ ruleId: own.id })).toBe(404)
  expect(await add({ ruleId: SECRETS_RULE.id })).toBe(400)
  expect(await add({ ruleId: SECRETS_RULE.id, fingerprint: 'f1', days: 366 })).toBe(400)
  expect(await add({ ruleId: SECRETS_RULE.id, fingerprint: 'f1', reason: '' })).toBe(400)
  expect(await add({ ruleId: SECRETS_RULE.id, fingerprint: 'f1' })).toBe(201)

  const other = await api.addProject('OTHER')
  await api.join(other.id, developer.id, 'owner')
  const [made] = PolicyExceptionListSchema.parse((await lead.call('GET', EXCEPTIONS)).json()).exceptions
  const elsewhere = `/projects/OTHER/policies/exceptions/${made!.id}`
  expect((await developer.call('DELETE', elsewhere)).statusCode).toBe(404)
  expect((await lead.call('DELETE', `${EXCEPTIONS}/nope`)).statusCode).toBe(404)
})
