import { randomUUID } from 'node:crypto'
import {
  PolicyPlacesSchema,
  PolicyPreviewSchema,
  PolicyProblemListSchema,
  SECRETS_RULE,
  type ChangedFile,
  type PolicyRule,
} from '@adlc/contracts'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import {
  policyResults,
  projectRepositories,
  repoBranches,
  repoFiles,
  runChanges,
  runs,
  runSteps,
} from '../db/schema.js'

const RULES = '/projects/DEMO/policies'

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

const file = (path: string): ChangedFile => ({
  path,
  ...{ oldPath: null, status: 'modified', additions: 1, deletions: 0, binary: false, excluded: false },
})
let minutes = 0
/** A run that ended, each one later than the one before. */
async function addRun(paths: string[] | null, values: Partial<typeof runs.$inferInsert> = {}): Promise<string> {
  const [run] = await api.db
    .insert(runs)
    .values({
      projectId,
      workflowName: 'Delivery',
      specSnapshot: WORKFLOW_TEMPLATES[0]!,
      driver: 'orchestrator',
      origin: 'web',
      userId: lead.id,
      status: 'completed',
      finishedAt: new Date(Date.UTC(2026, 0, 1, 0, minutes++)),
      ...values,
    } as typeof runs.$inferInsert)
    .returning()
  if (paths) await api.db.insert(runChanges).values({ runId: run!.id, files: paths.map(file) })
  return run!.id
}
const addResult = (runId: string, values: Partial<typeof policyResults.$inferInsert> = {}) => {
  const rule = values.rule ?? SECRETS_RULE
  return api.db.insert(policyResults).values({
    ...{ runId, stepId: 'build', layer: 'platform', version: 0, outcome: 'found', how: 'detected', count: 1 },
    ...values,
    rule,
    ruleId: rule.id,
  } as typeof policyResults.$inferInsert)
}
const rule = (values: object) => ({ id: randomUUID(), effect: 'block', ...values }) as PolicyRule
const protects = (path = 'db/') => rule({ kind: 'protected_paths', paths: [path] })
const preview = async (who: Person, rules: PolicyRule[], path = RULES) =>
  PolicyPreviewSchema.parse((await who.call('POST', `${path}/preview`, { rules })).json()).runs
const problems = async (who: Person, query = '') =>
  PolicyProblemListSchema.parse((await who.call('GET', `${RULES}/problems${query}`)).json())

it('shows what rules would have done, and saves nothing', async () => {
  const [first, second] = [await addRun(['db/1.sql', 'src/a.ts']), await addRun(['src/a.ts'])]
  const third = await addRun(null, { status: 'failed' })
  // None of these says anything about the work of the project.
  await addRun(['db/1.sql'], { purpose: 'benchmark' })
  await addRun(['db/1.sql'], { status: 'cancelled' })
  await addRun(['db/1.sql'], { status: 'running', finishedAt: null })

  expect(await preview(lead, [protects()])).toMatchObject([
    { id: third, effect: null, rules: [{ outcome: 'cannot_tell' }] },
    { id: second, effect: null, rules: [] },
    { id: first, effect: 'block', rules: [{ outcome: 'found', paths: ['db/1.sql'] }] },
  ])
  expect((await api.audit()).filter((entry) => entry.projectId === projectId)).toEqual([])
  expect((await lead.call('GET', RULES)).json()).toMatchObject({ project: { version: 0 } })
})

it('knows who approved, and what was found then', async () => {
  const [plain, approved] = [await addRun([]), await addRun([])]
  await api.db.insert(runSteps).values({
    ...{ runId: approved, stepId: 'ok', seq: 0, nodeId: 'ok', label: 'Approve', kind: 'approval', status: 'succeeded' },
    approval: { approved: true, comment: null, decidedBy: lead.id, decidedAt: '2026-01-01T00:00:00.000Z' },
  } as typeof runSteps.$inferInsert)
  const packages = rule({ kind: 'dependencies', effect: 'note' })
  await addResult(plain, { rule: packages, layer: 'project', count: 2 })
  await addResult(approved, { rule: packages, layer: 'project', outcome: 'ok', count: 0 })
  const rules = [rule({ kind: 'required_checks', checks: ['person_approved'] }), rule({ kind: 'dependencies' })]
  expect(await preview(lead, rules)).toMatchObject([
    { id: approved, effect: null, rules: [] },
    { id: plain, effect: 'block', rules: [{ count: 1 }, { count: 2 }] },
  ])
})

it('lets those try rules who could save them, and shows own rules on own runs', async () => {
  await addRun(['db/1.sql'])
  const mine = await addRun(['db/1.sql'], { userId: developer.id })
  const body = { rules: [protects()] }
  for (const [who, path, status] of [
    [developer, RULES, 403],
    [viewer, `${RULES}/mine`, 403],
    [outsider, RULES, 404],
  ] as const) {
    expect((await who.call('POST', `${path}/preview`, body)).statusCode).toBe(status)
  }
  expect((await preview(developer, body.rules, `${RULES}/mine`)).map(({ id }) => id)).toEqual([mine])
})

it('lists each problem of a run once, as it was at the end', async () => {
  const run = await addRun([])
  const [size, own, silent] = [
    rule({ kind: 'size', maxFiles: 1 }),
    protects(),
    rule({ kind: 'commands', commands: ['rm'] }),
  ]
  const at = (second: number) => ({ createdAt: new Date(Date.UTC(2026, 0, 2, 0, 0, second)) })
  await addResult(run, { stepId: 'plan', ...at(1) })
  await addResult(run, { stepId: 'build', count: 3, ...at(2) })
  // It was found first, and is gone at the end.
  await addResult(run, { rule: size, layer: 'project', stepId: 'plan', ...at(1) })
  await addResult(run, { rule: size, layer: 'project', stepId: 'build', outcome: 'ok', count: 0, ...at(2) })
  await addResult(run, { rule: own, layer: 'person', ...at(3) })
  await addResult(run, { rule: silent, layer: 'project', outcome: 'not_checked', ...at(3) })
  const other = await addRun([])
  await addResult(other, { outcome: 'not_checked', reason: 'No git', count: 0, ...at(4) })
  await addResult(await addRun([], { purpose: 'benchmark' }), at(5))

  const seen = await problems(viewer)
  expect(seen).toMatchObject({
    problems: [
      { run: { id: other }, result: { outcome: 'not_checked' } },
      { run: { id: run }, result: { stepId: 'build', count: 3 } },
    ],
    total: 2,
  })
  // The person who started the run also sees what their own rules found.
  expect((await problems(lead)).problems.map(({ result }) => result.layer)).toEqual(['platform', 'person', 'platform'])
  expect((await problems(viewer, `?runId=${run}`)).total).toBe(1)
  expect(await problems(viewer, '?page=2')).toEqual({ problems: [], total: 2 })
  expect((await viewer.call('GET', `${RULES}/problems?runId=x`)).statusCode).toBe(400)
  expect((await outsider.call('GET', `${RULES}/problems`)).statusCode).toBe(404)
})

it('offers the folders of the repository, or of what earlier runs changed', async () => {
  const places = async () => PolicyPlacesSchema.parse((await viewer.call('GET', `${RULES}/places`)).json())
  expect(await places()).toEqual({ source: 'runs', folders: [], files: [], isCut: false })
  await addRun(['web/src/a.ts', 'readme.md'])
  expect(await places()).toMatchObject({ folders: ['web/', 'web/src/'], files: ['readme.md', 'web/src/a.ts'] })

  const [repository] = await api.db
    .insert(projectRepositories)
    .values({ projectId, owner: 'acme', name: 'shop', status: 'ready' })
    .returning()
  const branch = async (name: string, isDefault: boolean, path: string) => {
    const [row] = await api.db
      .insert(repoBranches)
      .values({ repositoryId: repository!.id, name, remoteSha: 'a'.repeat(40), isDefault })
      .returning()
    const entry = { branchId: row!.id, mode: '100644' }
    await api.db.insert(repoFiles).values([
      { ...entry, path, dir: '', name: path, type: 'dir', mode: '040000' },
      {
        ...entry,
        path: `${path}/one.sql`,
        dir: path,
        name: 'one.sql',
        type: 'file',
        blobSha: 'b'.repeat(40),
        status: 'stored',
      },
    ])
  }
  await branch('main', true, 'db')
  await branch('other', false, 'old')
  expect(await places()).toEqual({ source: 'repository', folders: ['db/'], files: ['db/one.sql'], isCut: false })
  expect((await outsider.call('GET', `${RULES}/places`)).statusCode).toBe(404)
})
