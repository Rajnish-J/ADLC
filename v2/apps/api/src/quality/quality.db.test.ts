import { randomUUID } from 'node:crypto'
import {
  AgentVersionsSchema,
  ApiErrorSchema,
  ScorecardSchema,
  ScoredRunListSchema,
  SECRETS_RULE,
  TrendSchema,
} from '@adlc/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, expect, it } from 'vitest'
import { openTestApi } from '../../../../tests/apiProject.js'
import { WORKFLOW_TEMPLATES } from '../db/catalog.js'
import { policyResults, runChanges, runEvents, runs, runSteps, stepAssignments, testRuns } from '../db/schema.js'

const CARD = '/projects/DEMO/quality/scorecard'
const DAY = 86_400_000
const TREE = 'a'.repeat(40)

let api: Awaited<ReturnType<typeof openTestApi>>
type Person = Awaited<ReturnType<typeof api.person>>
let lead: Person
let developer: Person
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
})

type NewRun = Partial<typeof runs.$inferInsert>
/** Runs that took twenty minutes and ended two days ago. */
const runOf = (values: NewRun = {}): typeof runs.$inferInsert => {
  const finishedAt = values.finishedAt ?? new Date(Date.now() - 2 * DAY)
  return {
    id: randomUUID(),
    projectId,
    workflowName: 'Delivery',
    specSnapshot: WORKFLOW_TEMPLATES[0]!,
    driver: 'orchestrator',
    origin: 'web',
    status: 'completed',
    userId: developer.id,
    harness: 'claude-code',
    startedAt: new Date(finishedAt.getTime() - 20 * 60_000),
    finishedAt,
    ...values,
  }
}
async function addRuns(count: number, values: NewRun = {}): Promise<string[]> {
  const rows = Array.from({ length: count }, () => runOf(values))
  await api.db.insert(runs).values(rows)
  return rows.map(({ id }) => id!)
}
type NewStep = Partial<typeof runSteps.$inferInsert>
const addSteps = (runIds: string[], ...steps: NewStep[]) =>
  api.db.insert(runSteps).values(
    runIds.flatMap((runId) =>
      steps.map((step, seq) => ({
        runId,
        stepId: `step-${seq}`,
        nodeId: `node-${seq}`,
        seq,
        kind: 'agent' as const,
        label: 'Build',
        status: 'succeeded' as const,
        ...step,
      })),
    ),
  )
const card = async (query = '') => ScorecardSchema.parse((await lead.call('GET', `${CARD}${query}`)).json())
const code = (response: { json: () => unknown }) => ApiErrorSchema.parse(response.json()).error

it('is only for those who lead the project, and checks what it is asked', async () => {
  const viewer = await api.person('viewer', projectId)
  const outsider = await api.person(null)
  for (const path of ['', '/trend', '/runs', '/agents/implementer']) {
    expect((await lead.call('GET', `${CARD}${path}`)).statusCode, path).toBe(200)
    expect((await developer.call('GET', `${CARD}${path}`)).statusCode, path).toBe(403)
    expect((await viewer.call('GET', `${CARD}${path}`)).statusCode, path).toBe(403)
    expect((await outsider.call('GET', `${CARD}${path}`)).statusCode, path).toBe(404)
    expect(code(await lead.call('GET', `${CARD}${path}?days=8`)), path).toBe('invalid_request')
  }
  for (const query of ['by=user', 'by=userId', 'user=1']) {
    expect((await lead.call('GET', `${CARD}?${query}`)).statusCode, query).toBe(400)
  }
})

it('counts the runs of the project that ended in the time span', async () => {
  const [first] = await addRuns(10)
  await addRuns(2, { status: 'failed' })
  await addRuns(1, { status: 'cancelled' })
  await addRuns(1, { status: 'expired', startedAt: null })
  await addRuns(3, { status: 'running', finishedAt: null })
  await addRuns(20, { purpose: 'benchmark', status: 'failed' })
  await addRuns(1, { finishedAt: new Date(Date.now() - 40 * DAY) })
  const other = await api.addProject('OTHER')
  await addRuns(5, { projectId: other.id })

  const { all, rows, by } = await card('?days=30')
  expect(by).toBe('harness')
  expect(all.ended).toEqual({ completed: 10, failed: 2, cancelled: 1, expired: 1 })
  expect(all.measures.finished).toEqual({ kind: 'value', value: 10 / 12, runs: 12 })
  expect(all.measures.tokens).toEqual({ kind: 'not_reported' })
  expect(all.measures.policy_problems).toEqual({ kind: 'not_reported' })
  expect(rows.map(({ name }) => name)).toEqual(['claude-code'])
  expect((await card()).all.ended.completed).toBe(11)

  // Trying one of them again takes its first try away.
  expect(all.measures.first_try).toMatchObject({ value: 10 / 12 })
  await addRuns(1, { parentRunId: first!, status: 'expired', startedAt: null })
  expect((await card('?days=30')).all.measures.first_try).toMatchObject({ value: 10 / 12 })
  await addRuns(1, { parentRunId: first!, status: 'running', finishedAt: null })
  const again = (await card('?days=30')).all.measures
  expect(again.first_try).toMatchObject({ value: 9 / 12 })
  expect(again.rework).toMatchObject({ value: 1 / 12 })
})

it('reads steps, gates, approvals, tests, changes and rules', async () => {
  const ids = await addRuns(10)
  await addSteps(
    ids,
    { agentSlug: 'implementer', harness: 'claude-code', model: 'opus', toolCalls: 5, tokensIn: 100, tokensOut: 20 },
    { kind: 'gate', nodeId: 'gate', gatePass: false },
    { agentSlug: 'implementer', harness: 'claude-code', model: 'opus', nodeId: 'node-0', toolCalls: 7, tokensIn: 1 },
    { kind: 'gate', nodeId: 'gate', gatePass: true },
    // What another run did does not count here.
    { agentSlug: 'planner', harness: 'codex', toolCalls: 900, takenFromRunId: randomUUID() },
  )
  await api.db.insert(runEvents).values(
    ids.flatMap((runId) => {
      const at = (minute: number) => new Date(Date.now() - 2 * DAY - (20 - minute) * 60_000)
      return [
        { runId, seq: 0, at: at(1), type: 'step.started' as const, stepId: 'step-0' },
        { runId, seq: 1, at: at(2), type: 'approval.requested' as const, stepId: 'step-0' },
        { runId, seq: 2, at: at(12), type: 'approval.decided' as const, stepId: 'step-0' },
      ]
    }),
  )
  const time = new Date()
  await api.db.insert(testRuns).values(
    ids.flatMap((runId) =>
      [8, 7].map((passed, order) => ({
        id: randomUUID(),
        runId,
        runner: 'vitest' as const,
        name: 'Unit',
        passed,
        exitCode: 0,
        treeHash: TREE,
        startedAt: time,
        finishedAt: new Date(time.getTime() + order),
      })),
    ),
  )
  await api.db.insert(stepAssignments).values(
    ids.map((runId) => ({
      runId,
      stepId: 'step-2',
      nodeId: 'node-0',
      phase: 'execute' as const,
      harness: 'claude-code',
      status: 'submitted' as const,
      payload: {},
      result: { treeHash: TREE },
      submittedAt: time,
    })),
  )
  const result = {
    ruleId: SECRETS_RULE.id,
    layer: 'platform',
    rule: SECRETS_RULE,
    version: 0,
    how: 'detected',
  } as const
  await api.db.insert(policyResults).values(
    ids.flatMap((runId) => [
      { ...result, runId, stepId: 'step-0', outcome: 'found' as const },
      { ...result, runId, stepId: 'step-2', outcome: 'found' as const },
    ]),
  )

  const { all, rows } = await card('?by=agent')
  expect(rows.map(({ name }) => name)).toEqual(['implementer'])
  expect(all).toMatchObject({
    runsWithLostTests: 10,
    problems: { note: 0, approval: 0, block: 10 },
    measures: {
      finished: { value: 1 },
      first_try: { value: 0 },
      gates_passed: { value: 0.5 },
      tests_green: { value: 1 },
      rework: { value: 1 },
      tool_calls: { value: 12 },
      // One of the steps did not tell what came out.
      tokens: { kind: 'not_reported' },
      policy_problems: { value: 1 },
    },
  })
  const working = all.measures.working_time
  expect(working.kind === 'value' && Math.round(working.value / 60_000)).toBe(10)

  const [quiet] = await addRuns(1)
  await api.db.insert(runChanges).values({
    runId: quiet!,
    files: [
      {
        path: 'src/pay.test.ts',
        oldPath: null,
        status: 'deleted',
        additions: 0,
        deletions: 9,
        binary: false,
        excluded: false,
      },
    ],
  })
  expect((await card()).all.runsWithLostTests).toBe(11)
})

it('shows the runs behind a number, page by page', async () => {
  const older = await addRuns(40, { finishedAt: new Date(Date.now() - 3 * DAY) })
  const newer = await addRuns(20, { status: 'failed', harness: 'codex' })
  await addRuns(1, { status: 'cancelled' })
  const list = async (query: string) =>
    ScoredRunListSchema.parse((await lead.call('GET', `${CARD}/runs?${query}`)).json())

  const first = await list('measure=finished')
  expect([first.runs.length, first.total, first.withoutData]).toEqual([50, 60, 0])
  expect(first.runs[0]).toMatchObject({ status: 'failed', value: 0 })
  const second = await list('measure=finished&page=2')
  const shown = [...first.runs, ...second.runs].map(({ id }) => id)
  expect(shown.sort()).toEqual([...older, ...newer].sort())
  expect((await list('by=harness&of=codex&measure=finished')).total).toBe(20)
  expect(await list('by=harness&of=&measure=finished')).toMatchObject({ runs: [], total: 0 })
  expect(await list('measure=tokens')).toMatchObject({ runs: [], total: 0, withoutData: 60 })

  const trend = TrendSchema.parse((await lead.call('GET', `${CARD}/trend?days=7`)).json())
  expect(trend.points).toHaveLength(7)
  const known = trend.points.flatMap(({ measured }) => (measured.kind === 'value' ? [measured.value] : []))
  expect(known).toEqual([1, 0])
})

it('compares before and after the instructions of an agent changed', async () => {
  const before = await addRuns(10, { status: 'failed', finishedAt: new Date(Date.now() - 9 * DAY) })
  const after = await addRuns(10)
  await addSteps(before, { agentSlug: 'implementer', agentVersion: 'old' })
  await addSteps(after, { agentSlug: 'implementer', agentVersion: 'new' }, { agentSlug: 'planner', agentVersion: 'p' })
  const answer = await lead.call('GET', `${CARD}/agents/implementer`)
  const { versions } = AgentVersionsSchema.parse(answer.json())
  expect(versions.map(({ version, measures }) => [version, measures.finished])).toEqual([
    ['new', { kind: 'value', value: 1, runs: 10 }],
    ['old', { kind: 'value', value: 0, runs: 10 }],
  ])
  const behind = await lead.call('GET', `${CARD}/runs?by=agent&of=implementer&version=old&measure=finished`)
  expect(
    ScoredRunListSchema.parse(behind.json())
      .runs.map(({ id }) => id)
      .sort(),
  ).toEqual(before.sort())
})

it('says nothing about a person', async () => {
  const ids = await addRuns(12)
  await addSteps(ids, {
    agentSlug: 'implementer',
    approval: { approved: false, comment: 'Not like this', decidedBy: lead.id },
  })
  for (const path of ['', '/trend', '/runs', '/agents/implementer']) {
    const { body } = await lead.call('GET', `${CARD}${path}`)
    for (const secret of [developer.id, lead.id, 'example.com', 'Not like this']) {
      expect(body, path).not.toContain(secret)
    }
  }
})

it('answers about a year of runs in less than a second', async () => {
  const [ended, of] = [sql.raw(`'${new Date().toISOString()}'::timestamptz`), projectId]
  const spec = JSON.stringify(WORKFLOW_TEMPLATES[0])
  await api.db.execute(sql`
    insert into runs (project_id, workflow_name, spec_snapshot, driver, origin, status, harness, started_at, finished_at)
    select ${of}::uuid, 'Delivery', ${spec}::jsonb, 'orchestrator', 'web',
      (case when n % 4 = 0 then 'failed' else 'completed' end)::run_status,
      case when n % 2 = 0 then 'codex' else 'claude-code' end,
      ${ended} - n * interval '50 minutes' - interval '20 minutes', ${ended} - n * interval '50 minutes'
    from generate_series(1, 10000) n`)
  await api.db.execute(sql`
    insert into run_steps (run_id, step_id, seq, node_id, kind, label, status, agent_slug, harness, tool_calls)
    select r.id, 'step-' || n, n, 'node-' || n, 'agent', 'Build', 'succeeded', 'agent-' || n, r.harness, n
    from runs r, generate_series(1, 3) n`)
  await api.db.execute(sql`
    insert into run_events (run_id, seq, at, type, step_id)
    select r.id, n, r.started_at, case when n = 1 then 'approval.requested' when n = 2 then 'approval.decided'
      else 'tool.called' end, 'step-1'
    from runs r, generate_series(1, 30) n`)
  await api.db.execute(sql`analyze`)
  await card('?days=365') // The first question also opens connections.
  const started = performance.now()
  const { all } = await card('?days=365')
  const took = performance.now() - started
  expect(all.ended.completed + all.ended.failed).toBeGreaterThan(9_900)
  expect(took).toBeLessThan(1_000)
}, 60_000)
