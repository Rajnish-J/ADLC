import { randomUUID } from 'node:crypto'
import { DEBUG_SESSION_STATUSES, STEP_ASSIGNMENT_STATUSES } from '@adlc/contracts'
import { count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { STORY_DELIVERY } from './catalog.js'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import {
  debugSessions,
  diagnoses,
  organizations,
  projects,
  runChanges,
  runEvaluations,
  runEvents,
  runFeedback,
  runs,
  runSteps,
  stepAssignments,
  testResults,
  testRuns,
  users,
  workflows,
} from './schema.js'
import { createTestDatabase } from './testDatabase.js'

const DETAILS = [
  ...[runSteps, stepAssignments, runEvents, runEvaluations, runChanges, runFeedback],
  ...[testRuns, testResults, debugSessions, diagnoses],
]
const ONE_EACH = DETAILS.map(() => 1)
const NONE = DETAILS.map(() => 0)

let database: Awaited<ReturnType<typeof createTestDatabase>>
let ids: { project: string; user: string; workflow: string; run: string }

const run = <T>(work: (db: Db) => Promise<T>) => withDb(database.url, work)
const violates = (constraint: string) => ({ cause: { constraint } })
const at = new Date()
const DIAGNOSIS = { version: 1, timeline: [], causes: [], noAiReason: 'not_configured' as const }

beforeAll(async () => {
  database = await createTestDatabase()
  await run(runMigrations)
})
afterAll(() => database?.drop())

// Every test starts with one run that has one row in each detail table.
beforeEach(async () => {
  await run(async (db) => {
    await db.delete(projects)
    await db.delete(users)
    await db.delete(organizations)
    const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
    const orgId = org!.id
    const [project] = await db.insert(projects).values({ orgId, key: 'ONE', name: 'One' }).returning()
    const [user] = await db.insert(users).values({ orgId, email: 'ada@example.com', displayName: 'Ada' }).returning()
    const projectId = project!.id
    const userId = user!.id
    const [workflow] = await db
      .insert(workflows)
      .values({ projectId, name: 'Delivery', spec: STORY_DELIVERY })
      .returning()
    const [started] = await db
      .insert(runs)
      .values({
        projectId,
        userId,
        workflowId: workflow!.id,
        workflowVersion: 1,
        workflowName: 'Delivery',
        specSnapshot: STORY_DELIVERY,
        driver: 'orchestrator',
        origin: 'web',
        status: 'running',
      })
      .returning()
    const runId = started!.id
    const step = { runId, stepId: 'plan', nodeId: 'plan' }
    await db.insert(runSteps).values({ ...step, seq: 0, kind: 'agent', label: 'Plan', status: 'running' })
    await db.insert(stepAssignments).values({ ...step, phase: 'plan', harness: 'copilot', payload: {} })
    await db.insert(runEvents).values({ runId, seq: 0, at, type: 'step.started' })
    await db.insert(runEvaluations).values({ runId, stepId: 'gate', evaluator: 'tests', pass: true, required: true })
    await db.insert(runChanges).values({ runId })
    await db.insert(runFeedback).values({ runId, userId, rating: 1 })
    const testRunId = randomUUID()
    const times = { startedAt: at, finishedAt: at }
    await db.insert(testRuns).values({ id: testRunId, runId, runner: 'vitest', name: 'Unit tests', ...times })
    await db.insert(testResults).values({ testRunId, seq: 0, name: 'pays', status: 'failed' })
    const [session] = await db
      .insert(debugSessions)
      .values({ runId, testRunId, trigger: 'tests_failed', startedBy: userId })
      .returning()
    await db.insert(diagnoses).values({ ...DIAGNOSIS, sessionId: session!.id })
    ids = { project: projectId, user: userId, workflow: workflow!.id, run: runId }
  })
})

const detailCounts = (db: Db) =>
  Promise.all(DETAILS.map(async (table) => (await db.select({ rows: count() }).from(table))[0]!.rows))

describe('runs', () => {
  it('keep the workflow they started with when it changes or is deleted', async () => {
    const [row] = await run(async (db) => {
      await db.update(workflows).set({ spec: { ...STORY_DELIVERY, nodes: [], edges: [] }, version: 2 })
      await db.delete(workflows).where(eq(workflows.id, ids.workflow))
      return db.select().from(runs)
    })
    expect(row).toMatchObject({ workflowId: null, workflowVersion: 1, specSnapshot: STORY_DELIVERY })
  })

  it('stay when the user who started them is deleted, without that user’s feedback', async () => {
    const { rows, counts } = await run(async (db) => {
      await db.delete(users).where(eq(users.id, ids.user))
      return { rows: await db.select().from(runs), counts: await detailCounts(db) }
    })
    expect(rows.map(({ id, userId }) => [id, userId])).toEqual([[ids.run, null]])
    expect(counts).toEqual(DETAILS.map((table) => (table === runFeedback ? 0 : 1)))
  })

  it.each([
    ['the run', (db: Db) => db.delete(runs).where(eq(runs.id, ids.run))],
    ['the project', (db: Db) => db.delete(projects).where(eq(projects.id, ids.project))],
  ])('lose every detail together with %s', async (_name, remove) => {
    const counts = await run(async (db) => {
      expect(await detailCounts(db)).toEqual(ONE_EACH)
      await remove(db)
      return detailCounts(db)
    })
    expect(counts).toEqual(NONE)
  })
})

describe('step assignments', () => {
  it('start as pending and support every status', async () => {
    await run(async (db) => {
      expect((await db.select().from(stepAssignments))[0]!.status).toBe('pending')
      for (const status of STEP_ASSIGNMENT_STATUSES) {
        const [row] = await db.update(stepAssignments).set({ status }).returning()
        expect(row!.status).toBe(status)
      }
    })
  })

  it('exist once per step and phase', async () => {
    const add = (phase: 'plan' | 'execute') =>
      run((db) =>
        db
          .insert(stepAssignments)
          .values({ runId: ids.run, stepId: 'plan', nodeId: 'plan', phase, harness: 'copilot', payload: {} }),
      )
    await add('execute')
    await expect(add('plan')).rejects.toMatchObject(violates('step_assignments_run_id_step_id_phase_unique'))
  })
})

describe('details', () => {
  it('refuse a second event with the same number', async () => {
    await expect(
      run((db) => db.insert(runEvents).values({ runId: ids.run, seq: 0, at, type: 'usage' })),
    ).rejects.toMatchObject(violates('run_events_run_id_seq_pk'))
  })

  it('refuse a second verdict of the same evaluator on a step', async () => {
    const verdict = { runId: ids.run, stepId: 'gate', evaluator: 'tests', pass: false, required: true }
    await expect(run((db) => db.insert(runEvaluations).values(verdict))).rejects.toMatchObject(
      violates('run_evaluations_run_id_step_id_evaluator_pk'),
    )
  })

  it('refuse a rating other than 1 and -1', async () => {
    await expect(
      // @ts-expect-error The types already forbid it. This checks the database.
      run((db) => db.update(runFeedback).set({ rating: 0 })),
    ).rejects.toMatchObject(violates('run_feedback_rating'))
  })
})

describe('debug sessions', () => {
  it('start with collecting, support every status, and stay when their test run is deleted', async () => {
    await run(async (db) => {
      expect((await db.select().from(debugSessions))[0]!.status).toBe('collecting')
      for (const status of DEBUG_SESSION_STATUSES) {
        const [row] = await db.update(debugSessions).set({ status }).returning()
        expect(row!.status).toBe(status)
      }
      await db.delete(testRuns)
      expect(await db.select().from(debugSessions)).toMatchObject([{ testRunId: null }])
      expect(await db.select().from(testResults)).toEqual([])
    })
  })

  it('have each version of a diagnosis once, which names its model or why there was none', async () => {
    const [session] = await run((db) => db.select().from(debugSessions))
    const add = (values: object) =>
      run((db) => db.insert(diagnoses).values({ ...DIAGNOSIS, sessionId: session!.id, ...values }))
    await add({ version: 2 })
    await expect(add({ version: 2 })).rejects.toMatchObject(violates('diagnoses_session_id_version_unique'))
    const both = violates('diagnoses_model_or_reason')
    await expect(add({ version: 3, model: 'some-model' })).rejects.toMatchObject(both)
    await expect(add({ version: 3, noAiReason: null })).rejects.toMatchObject(both)
  })
})
