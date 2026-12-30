// The tables of rules, guidelines and benchmarks (#180), against a real Postgres.
import { randomUUID } from 'node:crypto'
import {
  BenchmarkSchema,
  BenchmarkSetupSchema,
  BenchmarkTaskSchema,
  BenchmarkTrySchema,
  DEFAULT_PROJECT_RULES,
  PolicyResultSchema,
  SECRETS_RULE,
} from '@adlc/contracts'
import { count, eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { STORY_DELIVERY } from './catalog.js'
import { withDb, type Db } from './client.js'
import { runMigrations } from './migrate.js'
import {
  benchmarks,
  benchmarkSetups,
  benchmarkTasks,
  benchmarkTries,
  guidelines,
  organizations,
  policies,
  policyExceptions,
  policyResults,
  projects,
  runs,
  users,
} from './schema.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>
let ids: { project: string; user: string; run: string }

const run = <T>(work: (db: Db) => Promise<T>) => withDb(database.url, work)
const violates = (constraint: string) => ({ cause: { constraint } })
const asJson = (row: unknown) => JSON.parse(JSON.stringify(row)) as Record<string, unknown>
const inADay = () => new Date(Date.now() + 86_400_000)
const TASK = {
  title: 'Retry a payment',
  text: 'Try a payment again.',
  startCommit: 'a'.repeat(40),
  solutionCommit: 'b'.repeat(40),
  testFiles: ['src/pay.test.ts'],
  prepare: ['npm ci'],
  commands: ['npm test'],
}

beforeAll(async () => {
  database = await createTestDatabase()
  await run(runMigrations)
})
afterAll(() => database?.drop())

beforeEach(async () => {
  await run(async (db) => {
    await db.delete(projects)
    await db.delete(users)
    await db.delete(organizations)
    const [org] = await db.insert(organizations).values({ name: 'Test', slug: 'test' }).returning()
    const orgId = org!.id
    const [project] = await db.insert(projects).values({ orgId, key: 'ONE', name: 'One' }).returning()
    const [user] = await db.insert(users).values({ orgId, email: 'ada@example.com', displayName: 'Ada' }).returning()
    const [started] = await db
      .insert(runs)
      .values({
        projectId: project!.id,
        userId: user!.id,
        workflowName: 'Delivery',
        specSnapshot: STORY_DELIVERY,
        driver: 'orchestrator',
        origin: 'web',
        status: 'running',
      })
      .returning()
    ids = { project: project!.id, user: user!.id, run: started!.id }
  })
})

it('counts a run as work unless it says otherwise', async () => {
  const [row] = await run((db) => db.select({ purpose: runs.purpose }).from(runs))
  expect(row).toEqual({ purpose: 'work' })
})

describe('Rules and guidelines', () => {
  it('are there once for the project and once for each person', async () => {
    await run(async (db) => {
      const rules = [...DEFAULT_PROJECT_RULES]
      const ofProject = { projectId: ids.project, rules }
      await db.insert(policies).values([ofProject, { ...ofProject, userId: ids.user }])
      await expect(db.insert(policies).values(ofProject)).rejects.toMatchObject(
        violates('policies_project_id_user_id_unique'),
      )
      const text = { projectId: ids.project, text: 'Write the test first.' }
      await db.insert(guidelines).values([text, { ...text, userId: ids.user }])
      await expect(db.insert(guidelines).values({ ...text, userId: ids.user })).rejects.toMatchObject(
        violates('guidelines_project_id_user_id_unique'),
      )
      // What a person set goes with them, and that of the project stays.
      await db.delete(users).where(eq(users.id, ids.user))
      expect(await db.select({ version: policies.version, userId: policies.userId }).from(policies)).toEqual([
        { version: 1, userId: null },
      ])
      expect(await db.select({ userId: guidelines.userId }).from(guidelines)).toEqual([{ userId: null }])
    })
  })

  it('leave a result with the rule and its version, once for each check', async () => {
    await run(async (db) => {
      const result = {
        runId: ids.run,
        ruleId: SECRETS_RULE.id,
        layer: 'platform' as const,
        rule: SECRETS_RULE,
        version: 0,
        outcome: 'not_checked' as const,
        how: 'detected' as const,
        reason: 'There is no git repository.',
      }
      const [row] = await db
        .insert(policyResults)
        .values({ ...result, stepId: 'build-1' })
        .returning()
      expect(PolicyResultSchema.parse(asJson(row))).toMatchObject({ rule: SECRETS_RULE, findings: [], decision: null })
      await db.insert(policyResults).values(result)
      await expect(db.insert(policyResults).values(result)).rejects.toMatchObject(
        violates('policy_results_run_id_step_id_rule_id_how_unique'),
      )
    })
  })

  it('except a secret only by naming it', async () => {
    await run(async (db) => {
      const exception = {
        projectId: ids.project,
        ruleId: SECRETS_RULE.id,
        kind: 'secrets' as const,
        path: 'test/keys.ts',
        reason: 'A made-up key for a test.',
        createdBy: ids.user,
        expiresAt: inADay(),
      }
      await expect(db.insert(policyExceptions).values(exception)).rejects.toMatchObject(
        violates('policy_exceptions_secret_is_named'),
      )
      await db.insert(policyExceptions).values({ ...exception, fingerprint: 'f1' })
    })
  })
})

describe('A benchmark', () => {
  it('has the shapes of the contracts, and each try once', async () => {
    await run(async (db) => {
      const checkedAt = new Date()
      const [task] = await db
        .insert(benchmarkTasks)
        .values({ ...TASK, projectId: ids.project, checkedAt })
        .returning()
      expect(BenchmarkTaskSchema.parse(asJson(task))).toMatchObject({ version: 1, archivedAt: null })
      const [benchmark] = await db
        .insert(benchmarks)
        .values({
          projectId: ids.project,
          name: 'December',
          tries: 3,
          tasks: [{ ...TASK, id: task!.id, version: 1 }],
        })
        .returning()
      expect(BenchmarkSchema.parse(asJson(benchmark))).toMatchObject({ status: 'waiting', withJudge: false })
      const [setup] = await db
        .insert(benchmarkSetups)
        .values({
          benchmarkId: benchmark!.id,
          seq: 0,
          label: 'Claude Code',
          harness: 'claude-code',
          workflowName: 'Delivery',
          workflowVersion: 1,
          agentsHash: 'h',
        })
        .returning()
      expect(BenchmarkSetupSchema.parse(asJson(setup))).toMatchObject({ workflowId: null, model: null })
      const first = { benchmarkId: benchmark!.id, taskId: task!.id, setupId: setup!.id, number: 1, seq: 0 }
      const [attempt] = await db
        .insert(benchmarkTries)
        .values({ ...first, runId: ids.run })
        .returning()
      expect(BenchmarkTrySchema.parse(asJson(attempt))).toMatchObject({ status: 'waiting', runId: ids.run })
      await expect(db.insert(benchmarkTries).values({ ...first, seq: 1 })).rejects.toMatchObject(
        violates('benchmark_tries_one_of_each'),
      )
      const other = { ...first, taskId: randomUUID(), seq: 1, runId: ids.run }
      await expect(db.insert(benchmarkTries).values(other)).rejects.toMatchObject(
        violates('benchmark_tries_run_id_unique'),
      )
      // The result of a try stays when its run is deleted, and all of it goes with the project.
      await db.delete(runs)
      expect(await db.select({ runId: benchmarkTries.runId }).from(benchmarkTries)).toEqual([{ runId: null }])
      await db.delete(projects)
      expect(await db.select({ rows: count() }).from(benchmarkTries)).toEqual([{ rows: 0 }])
    })
  })
})
