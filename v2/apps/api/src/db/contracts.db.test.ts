// The tables and the shared contracts describe the same data: seeded rows, sent as JSON, are valid DTOs.
import {
  AgentSchema,
  MemberSchema,
  MeSchema,
  ProjectAgentSchema,
  ProjectSchema,
  RunChangesSchema,
  RunEvaluationSchema,
  RunEventSchema,
  RunFeedbackSchema,
  RunSchema,
  RunStepSchema,
  SkillSchema,
  StepAssignmentSchema,
  UserSchema,
  WorkflowSchema,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { STORY_DELIVERY } from './catalog.js'
import { withDb } from './client.js'
import { runMigrations } from './migrate.js'
import {
  agents,
  organizations,
  projectAgents,
  projectMembers,
  projects,
  runChanges,
  runEvaluations,
  runEvents,
  runFeedback,
  runs,
  runSteps,
  skills,
  stepAssignments,
  users,
  workflows,
} from './schema.js'
import { seed } from './seed.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>

const asJson = (value: unknown): unknown => JSON.parse(JSON.stringify(value))

beforeAll(async () => {
  database = await createTestDatabase()
  await withDb(database.url, async (db) => {
    await runMigrations(db)
    await seed(db)
  })
})
afterAll(() => database?.drop())

it('user rows are valid User and Me values', async () => {
  const rows = await withDb(database.url, (db) =>
    db
      .select({ user: users, organization: organizations })
      .from(users)
      .innerJoin(organizations, eq(users.orgId, organizations.id)),
  )
  expect(rows).toHaveLength(3)
  for (const row of rows) {
    expect(UserSchema.parse(asJson(row.user)).email).toBe(row.user.email)
    expect(MeSchema.parse(asJson(row)).organization.slug).toBe('demo')
  }
})

it('project rows are valid Project values, active or archived', async () => {
  const [active, archived] = await withDb(database.url, async (db) => {
    const [before] = await db.select().from(projects)
    const [after] = await db.update(projects).set({ archivedAt: new Date() }).returning()
    return [before!, after!]
  })
  expect(ProjectSchema.parse(asJson(active))).toMatchObject({ key: 'DEMO', settings: {}, archivedAt: null })
  expect(ProjectSchema.parse(asJson(archived)).archivedAt).toBe(archived!.archivedAt!.toISOString())
})

it('membership rows are valid Member values', async () => {
  const rows = await withDb(database.url, (db) =>
    db
      .select({ user: users, role: projectMembers.role, createdAt: projectMembers.createdAt })
      .from(projectMembers)
      .innerJoin(users, eq(projectMembers.userId, users.id)),
  )
  expect(rows.map((row) => MemberSchema.parse(asJson(row)).role).sort()).toEqual(['developer', 'owner'])
})

it('catalog rows are valid Agent, Skill, ProjectAgent and Workflow values', async () => {
  await withDb(database.url, async (db) => {
    const [project] = await db.select().from(projects)
    await db.insert(skills).values([
      { slug: 'release-notes', name: 'Release notes', source: 'builtin' },
      {
        slug: 'style',
        name: 'Style',
        source: 'repository',
        projectId: project!.id,
        branch: 'main',
        sourcePath: 'skills/style.md',
        minProjectRole: 'lead',
        issues: ['No description'],
      },
    ])
    const valid = {
      agents: (await db.select().from(agents)).map((row) => AgentSchema.parse(asJson(row))),
      skills: (await db.select().from(skills)).map((row) => SkillSchema.parse(asJson(row))),
      projectAgents: (await db.select().from(projectAgents)).map((row) => ProjectAgentSchema.parse(asJson(row))),
      workflows: (await db.select().from(workflows)).map((row) => WorkflowSchema.parse(asJson(row))),
    }
    expect(Object.values(valid).map((rows) => rows.length)).toEqual([5, 2, 5, 4])
  })
})

it('run rows are valid run values, both nearly empty and filled in', async () => {
  const now = new Date()
  await withDb(database.url, async (db) => {
    const [project] = await db.select().from(projects)
    const [user] = await db.select().from(users)
    const base = {
      projectId: project!.id,
      workflowName: STORY_DELIVERY.name,
      specSnapshot: STORY_DELIVERY,
      driver: 'orchestrator',
      origin: 'web',
    } as const
    const [empty, full] = await db
      .insert(runs)
      .values([
        { ...base, status: 'requested' },
        {
          ...base,
          status: 'awaiting_approval',
          userId: user!.id,
          harness: 'claude-code',
          prompt: 'Fix the typo',
          pendingApproval: { stepId: 'plan', kind: 'plan', question: 'Approve the plan?', context: '1. Fix it' },
          claimedAt: now,
          startedAt: now,
        },
      ])
      .returning()
    expect(RunSchema.parse(asJson(empty))).toMatchObject({ status: 'requested', startedAt: null })
    expect(RunSchema.parse(asJson(full))).toMatchObject({ harness: 'claude-code', startedAt: now.toISOString() })

    const runId = full!.id
    const step = { runId, nodeId: 'plan', kind: 'agent', label: 'Plan' } as const
    const steps = await db
      .insert(runSteps)
      .values([
        { ...step, stepId: 'plan', seq: 0, status: 'running' },
        {
          ...step,
          stepId: 'plan#2',
          seq: 1,
          status: 'succeeded',
          agentSlug: 'planner',
          harness: 'copilot',
          skills: ['style'],
          skillsUsed: [{ slug: 'style', evidence: 'observed' }],
          approval: { approved: true, comment: null, decidedBy: user!.id },
          changedFiles: ['a.ts'],
          startedAt: now,
          finishedAt: now,
        },
      ])
      .returning()
    for (const row of steps) RunStepSchema.parse(asJson(row))

    const [assignment] = await db
      .insert(stepAssignments)
      .values({ runId, stepId: 'plan', nodeId: 'plan', phase: 'plan', harness: 'copilot', payload: { a: 1 } })
      .returning()
    StepAssignmentSchema.parse(asJson(assignment))

    const [event] = await db.insert(runEvents).values({ runId, seq: 0, at: now, type: 'plan.submitted' }).returning()
    RunEventSchema.parse(asJson(event))

    const [evaluation] = await db
      .insert(runEvaluations)
      .values({ runId, stepId: 'gate', evaluator: 'coherence', score: 3.5, threshold: 3, pass: true, required: false })
      .returning()
    RunEvaluationSchema.parse(asJson(evaluation))

    const file = { path: 'b.ts', oldPath: 'a.ts', status: 'renamed', additions: 1, deletions: 0 } as const
    const [changes] = await db
      .insert(runChanges)
      .values({
        runId,
        files: [{ ...file, binary: false, excluded: false }],
        commits: [{ sha: 'de5bbc8', message: 'Rename', committedAt: now.toISOString() }],
      })
      .returning()
    RunChangesSchema.parse(asJson(changes))

    const [feedback] = await db.insert(runFeedback).values({ runId, userId: user!.id, rating: -1 }).returning()
    RunFeedbackSchema.parse(asJson(feedback))
  })
})
