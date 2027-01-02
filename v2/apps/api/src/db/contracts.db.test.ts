// The tables and the shared contracts describe the same data: seeded rows, sent as JSON, are valid DTOs.
import {
  AgentSchema,
  AuditEntrySchema,
  BoardSchema,
  EMBEDDING_DIMENSIONS,
  DebugSessionSchema,
  DiagnosisSchema,
  GitConnectionSchema,
  GitHubAuthorizationSchema,
  MemberSchema,
  MemoryItemSchema,
  MeSchema,
  ProjectAgentSchema,
  ProjectRepositorySchema,
  ProjectSchema,
  RepoBlobSchema,
  RepoBranchSchema,
  RepoFileDraftSchema,
  RepoFileSchema,
  RepoSyncSchema,
  RunChangesSchema,
  RunEvaluationSchema,
  RunEventSchema,
  RunFeedbackSchema,
  RunSchema,
  RunStepSchema,
  SkillSchema,
  StepAssignmentSchema,
  StoryActivitySchema,
  StoryExternalLinkSchema,
  storyKey,
  StorySchema,
  StoryTaskSchema,
  TestCaseSchema,
  TestRunSchema,
  UserSchema,
  WorkflowSchema,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { STORY_DELIVERY, WORKFLOW_TEMPLATES } from './catalog.js'
import { withDb } from './client.js'
import { runMigrations } from './migrate.js'
import {
  agents,
  auditLog,
  gitConnections,
  githubUserTokens,
  memoryItems,
  organizations,
  projectAgents,
  projectBoards,
  projectMembers,
  projectRepositories,
  projects,
  repoBlobs,
  repoBranches,
  repoFileDrafts,
  repoFiles,
  repoSyncs,
  debugSessions,
  diagnoses,
  runChanges,
  runEvaluations,
  runEvents,
  runFeedback,
  runs,
  runSteps,
  skills,
  stepAssignments,
  stories,
  storyActivity,
  storyExternalLinks,
  storyTasks,
  testResults,
  testRuns,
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
    expect(Object.values(valid).map((rows) => rows.length)).toEqual([5, 2, 5, 2 * WORKFLOW_TEMPLATES.length])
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

it('debug rows are valid test, session and diagnosis values', async () => {
  await withDb(database.url, async (db) => {
    const rows = {
      runs: (await db.select().from(testRuns)).map((row) => TestRunSchema.parse(asJson(row))),
      cases: (await db.select().from(testResults)).map((row) => TestCaseSchema.parse(asJson(row))),
      sessions: (await db.select().from(debugSessions)).map((row) => DebugSessionSchema.parse(asJson(row))),
      diagnoses: (await db.select().from(diagnoses)).map((row) => DiagnosisSchema.parse(asJson(row))),
    }
    expect(Object.values(rows).map((list) => list.length)).toEqual([1, 2, 1, 1])
  })
})

it('story rows are valid story, task, link, activity and run values, both nearly empty and filled in', async () => {
  const now = new Date()
  const issue = {
    provider: 'github',
    issueId: 'octocat/hello#1',
    url: 'https://github.com/octocat/hello/issues/1',
  } as const
  await withDb(database.url, async (db) => {
    const [project] = await db.select().from(projects)
    const [user] = await db.select().from(users)
    const projectId = project!.id
    const people = { assigneeId: user!.id, createdById: user!.id }
    const [empty, full] = await db
      .insert(stories)
      .values([
        { projectId, number: 101, title: 'Nearly empty' },
        {
          ...people,
          projectId,
          number: 102,
          title: 'Filled in',
          status: 'in_progress',
          priority: 'critical',
          labels: ['api'],
          acceptanceCriteria: [{ id: '1', text: 'It works', met: false }],
          isBlocked: true,
          blockedReason: 'Waiting for access',
          dueDate: '2026-12-31',
          rank: 1.5,
        },
      ])
      .returning()
    const storyDto = (row: typeof empty, person: typeof user | null) =>
      StorySchema.parse(
        asJson({ ...row, key: storyKey(project!.key, row!.number), assignee: person, createdBy: person }),
      )
    expect(storyDto(empty, null)).toMatchObject({ key: 'DEMO-101', status: 'draft', priority: 'medium', dueDate: null })
    expect(storyDto(full, user!)).toMatchObject({ key: 'DEMO-102', dueDate: '2026-12-31', assignee: { id: user!.id } })

    const storyId = full!.id
    const tasks = await db
      .insert(storyTasks)
      .values([
        { storyId, number: 1, title: 'Nearly empty' },
        { ...people, storyId, number: 2, title: 'Filled in', status: 'done', issue },
      ])
      .returning()
    const taskDtos = tasks.map((row) => StoryTaskSchema.parse(asJson({ ...row, assignee: null, createdBy: user })))
    expect(taskDtos.map((task) => task.issue)).toEqual([null, issue])

    const links = await db
      .insert(storyExternalLinks)
      .values([
        { storyId, ...issue },
        { storyId, ...issue, issueId: 'octocat/hello#2', title: 'Crash', state: 'open', syncedAt: now },
      ])
      .returning()
    expect(links.map((row) => StoryExternalLinkSchema.parse(asJson(row)).state)).toEqual([null, 'open'])

    const activity = await db
      .insert(storyActivity)
      .values([
        { storyId, kind: 'run_finished' },
        { storyId, kind: 'status_changed', actorId: user!.id, data: { from: 'ready', to: 'in_progress' } },
      ])
      .returning()
    expect(activity.map((row) => StoryActivitySchema.parse(asJson(row)).kind)).toEqual([
      'run_finished',
      'status_changed',
    ])

    const [run] = await db
      .insert(runs)
      .values({
        projectId,
        storyId,
        taskId: tasks[0]!.id,
        workflowName: STORY_DELIVERY.name,
        specSnapshot: STORY_DELIVERY,
        driver: 'orchestrator',
        origin: 'web',
        status: 'requested',
      })
      .returning()
    expect(RunSchema.parse(asJson(run))).toMatchObject({ storyId, taskId: tasks[0]!.id })
  })
})

it('board and audit rows are valid Board and AuditEntry values', async () => {
  await withDb(database.url, async (db) => {
    const boards = await db.select().from(projectBoards)
    expect(boards.map((row) => BoardSchema.parse(asJson(row)).isDefault)).toEqual([true])

    const [project] = await db.select().from(projects)
    const entry = { orgId: project!.orgId, targetType: 'story', targetId: '1', client: 'web' } as const
    const entries = await db
      .insert(auditLog)
      .values([
        { ...entry, action: 'story.created', after: { title: 'A' } },
        { ...entry, action: 'story.deleted', projectId: project!.id, before: { title: 'A' }, client: 'api' },
      ])
      .returning()
    expect(entries.map((row) => AuditEntrySchema.parse(asJson(row)).client)).toEqual(['web', 'api'])
  })
})

it('memory rows are valid MemoryItem values, with and without an embedding', async () => {
  const now = new Date()
  await withDb(database.url, async (db) => {
    const [project] = await db.select().from(projects)
    const [user] = await db.select().from(users)
    const [story] = await db.insert(stories).values({ projectId: project!.id, number: 99, title: 'Memory' }).returning()
    const [empty] = await db
      .insert(memoryItems)
      .values({ projectId: project!.id, scope: 'project', title: 'A' })
      .returning()
    const [full] = await db
      .insert(memoryItems)
      .values({
        projectId: project!.id,
        scope: 'story',
        storyId: story!.id,
        kind: 'decision',
        status: 'proposed',
        title: 'Use pgvector',
        content: 'For semantic search.',
        tags: ['db'],
        fileRefs: [{ path: 'apps/api/src/db/schema.ts', startLine: 1, endLine: 2 }],
        source: 'run',
        sourceRef: 'run:1',
        promotedFromId: empty!.id,
        createdById: user!.id,
        decidedById: user!.id,
        decidedAt: now,
        decisionComment: 'Agreed',
        embedding: new Array<number>(EMBEDDING_DIMENSIONS).fill(0.5),
        embeddingModel: 'text-embedding-3-small',
        embeddingHash: 'hash',
        embeddedAt: now,
      })
      .returning()
    expect(MemoryItemSchema.parse(asJson(empty))).toMatchObject({ scope: 'project', embeddingModel: null })
    const item = MemoryItemSchema.parse(asJson(full))
    expect(item).toMatchObject({ storyId: story!.id, embeddedAt: now.toISOString() })
    expect(item).not.toHaveProperty('embedding')
  })
})

it('repository rows are valid connection, repository, branch, blob, file, draft and sync values', async () => {
  const now = new Date()
  const sha = { a: 'a'.repeat(40), b: 'b'.repeat(40), c: 'c'.repeat(40) }
  await withDb(database.url, async (db) => {
    const [project] = await db.select().from(projects)
    const [user] = await db.select().from(users)
    const [connection] = await db
      .insert(gitConnections)
      .values({
        orgId: project!.orgId,
        kind: 'pat',
        owner: 'octocat',
        name: 'Ops',
        credentialEnc: 'v1:x',
        credentialHint: '6789',
        expiresAt: now,
        createdById: user!.id,
      })
      .returning()
    const dto = GitConnectionSchema.parse(asJson(connection))
    expect(dto).toMatchObject({ kind: 'pat', owner: 'octocat', credentialHint: '6789', expiresAt: now.toISOString() })
    expect(dto).not.toHaveProperty('credentialEnc')

    const [installation] = await db
      .insert(gitConnections)
      .values({
        orgId: project!.orgId,
        kind: 'app_installation',
        owner: 'octo-org',
        name: 'octo-org',
        accountType: 'organization',
        installationId: 42,
        repositorySelection: 'all',
      })
      .returning()
    expect(GitConnectionSchema.parse(asJson(installation))).toMatchObject({
      kind: 'app_installation',
      installationId: 42,
      credentialHint: null,
    })

    const [authorization] = await db
      .insert(githubUserTokens)
      .values({ userId: user!.id, githubAccountId: '583231', refreshTokenEnc: 'v1:x', refreshExpiresAt: now })
      .returning()
    const authorizationDto = GitHubAuthorizationSchema.parse(asJson({ ...authorization, hint: null, expiresAt: now }))
    expect(authorizationDto).toMatchObject({ userId: user!.id, kind: 'app', expiresAt: now.toISOString() })
    expect(authorizationDto).not.toHaveProperty('refreshTokenEnc')

    const [repository] = await db
      .insert(projectRepositories)
      .values({ projectId: project!.id, owner: 'octocat', name: 'hello', connectionId: connection!.id })
      .returning()
    expect(ProjectRepositorySchema.parse(asJson(repository))).toMatchObject({ status: 'queued', defaultBranch: null })
    const repositoryId = repository!.id

    const branches = await db
      .insert(repoBranches)
      .values([
        { repositoryId, name: 'dev', remoteSha: sha.a },
        {
          repositoryId,
          name: 'main',
          remoteSha: sha.a,
          indexedSha: sha.a,
          indexedAt: now,
          isDefault: true,
          commitMessage: 'Init',
          commitAuthor: 'Ada',
          committedAt: now,
          fileCount: 2,
          ignoredCount: 1,
        },
      ])
      .returning()
    for (const row of branches) RepoBranchSchema.parse(asJson(row))

    const [blob] = await db.insert(repoBlobs).values({ repositoryId, sha: sha.b, size: 2, content: 'hi' }).returning()
    RepoBlobSchema.parse(asJson(blob))

    const branchId = branches[1]!.id
    const files = await db
      .insert(repoFiles)
      .values([
        { branchId, path: 'src', dir: '', name: 'src', type: 'dir', mode: '040000' },
        {
          branchId,
          path: 'src/a.ts',
          dir: 'src',
          name: 'a.ts',
          type: 'file',
          mode: '100644',
          blobSha: sha.b,
          size: 2,
          status: 'stored',
        },
        {
          branchId,
          path: 'logo.png',
          dir: '',
          name: 'logo.png',
          type: 'file',
          mode: '100644',
          blobSha: sha.c,
          size: 9,
          status: 'binary',
        },
      ])
      .returning()
    expect(files.map((row) => RepoFileSchema.parse(asJson(row)).status)).toEqual([null, 'stored', 'binary'])

    const [draft] = await db
      .insert(repoFileDrafts)
      .values({
        repositoryId,
        branch: 'main',
        path: 'src/a.ts',
        userId: user!.id,
        baseBlobSha: sha.b,
        content: 'hey',
        conflictBlobSha: sha.c,
      })
      .returning()
    expect(RepoFileDraftSchema.parse(asJson(draft))).toMatchObject({ baseBlobSha: sha.b, conflictBlobSha: sha.c })

    const syncs = await db
      .insert(repoSyncs)
      .values([
        { repositoryId, trigger: 'link' },
        {
          repositoryId,
          trigger: 'branch',
          branch: 'main',
          status: 'succeeded',
          requestedById: user!.id,
          stats: {
            branches: [
              {
                name: 'main',
                sha: sha.a,
                files: 2,
                stored: 1,
                added: 2,
                changed: 0,
                removed: 0,
                ignored: 1,
                notStored: { binary: 1 },
              },
            ],
            catalog: { agents: 0, skills: 0, added: 0, updated: 0, removed: 0 },
          },
          startedAt: now,
          finishedAt: now,
        },
      ])
      .returning()
    expect(syncs.map((row) => RepoSyncSchema.parse(asJson(row)).status)).toEqual(['queued', 'succeeded'])
  })
})
