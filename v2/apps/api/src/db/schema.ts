// The Postgres schema. After a change, run `npm run db:generate -w @adlc/api` and commit the new migration.
// The enum values come from @adlc/contracts, so the database and the API contract always agree.
import {
  CATALOG_SOURCES,
  EXECUTION_TARGETS,
  ISSUE_PROVIDERS,
  OAUTH_PROVIDERS,
  ORG_ROLES,
  PROJECT_ROLES,
  RUN_DRIVERS,
  RUN_ORIGINS,
  RUN_STATUSES,
  RUN_STEP_STATUSES,
  STEP_ASSIGNMENT_STATUSES,
  STEP_PHASES,
  STORY_ACTIVITY_KINDS,
  STORY_PRIORITIES,
  STORY_STATUSES,
  TASK_STATUSES,
  type AcceptanceCriterion,
  type ApprovalDecision,
  type AuditClient,
  type BoardColumn,
  type ChangedFile,
  type IssueLink,
  type IssueState,
  type NodeKind,
  type PendingApproval,
  type RunCommit,
  type RunEventType,
  type RunRating,
  type SkillUse,
  type WorkflowSpec,
} from '@adlc/contracts'
import { sql } from 'drizzle-orm'
import {
  bigint,
  boolean,
  check,
  date,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgEnum,
  pgSchema,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core'

export const orgRole = pgEnum('org_role', ORG_ROLES)
export const projectRole = pgEnum('project_role', PROJECT_ROLES)
export const oauthProvider = pgEnum('oauth_provider', OAUTH_PROVIDERS)
export const catalogSource = pgEnum('catalog_source', CATALOG_SOURCES)
export const executionTarget = pgEnum('execution_target', EXECUTION_TARGETS)
export const runStatus = pgEnum('run_status', RUN_STATUSES)
export const runOrigin = pgEnum('run_origin', RUN_ORIGINS)
export const runDriver = pgEnum('run_driver', RUN_DRIVERS)
export const runStepStatus = pgEnum('run_step_status', RUN_STEP_STATUSES)
export const stepPhase = pgEnum('step_phase', STEP_PHASES)
export const stepAssignmentStatus = pgEnum('step_assignment_status', STEP_ASSIGNMENT_STATUSES)
export const storyStatus = pgEnum('story_status', STORY_STATUSES)
export const storyPriority = pgEnum('story_priority', STORY_PRIORITIES)
export const taskStatus = pgEnum('task_status', TASK_STATUSES)
export const issueProvider = pgEnum('issue_provider', ISSUE_PROVIDERS)
export const storyActivityKind = pgEnum('story_activity_kind', STORY_ACTIVITY_KINDS)

/** Reserved for the checkpoints of LangGraph, which creates its own tables there. Never add a table to it here. */
export const orchestratorSchema = pgSchema('orchestrator')

const id = uuid('id').primaryKey().defaultRandom()
const createdAt = timestamp('created_at', { withTimezone: true }).notNull().defaultNow()
const updatedAt = timestamp('updated_at', { withTimezone: true }).notNull().defaultNow()

export const organizations = pgTable('organizations', {
  id,
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  createdAt,
})

export const users = pgTable(
  'users',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id),
    /** Always lowercase, so one address can never belong to two users. */
    email: text('email').notNull().unique(),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    orgRole: orgRole('org_role').notNull().default('member'),
    createdAt,
  },
  (t) => [check('users_email_lowercase', sql`${t.email} = lower(${t.email})`)],
)

/** The Google and GitHub accounts a user signs in with. */
export const oauthIdentities = pgTable(
  'oauth_identities',
  {
    provider: oauthProvider('provider').notNull(),
    /** The provider's own id for the account. Unlike the email, it never changes. */
    providerAccountId: text('provider_account_id').notNull(),
    /** The address the provider reported, in lowercase. It can differ from the user's email. */
    email: text('email').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt,
  },
  (t) => [
    primaryKey({ columns: [t.provider, t.providerAccountId] }),
    index('oauth_identities_user_id_idx').on(t.userId),
    check('oauth_identities_email_lowercase', sql`${t.email} = lower(${t.email})`),
  ],
)

export const projects = pgTable(
  'projects',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id),
    /** Short uppercase key, for example DEMO. */
    key: text('key').notNull(),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    settings: jsonb('settings').$type<Record<string, unknown>>().notNull().default({}),
    /** The number the next story gets. It only goes up, so the number of a deleted story is never used again. */
    nextStoryNumber: integer('next_story_number').notNull().default(1),
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    createdAt,
  },
  (t) => [unique('projects_org_id_key_unique').on(t.orgId, t.key)],
)

export const projectMembers = pgTable(
  'project_members',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: projectRole('role').notNull(),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.projectId, t.userId] }), index('project_members_user_id_idx').on(t.userId)],
)

// Catalog: agents, skills and workflows.

/** The columns that agents and skills share. */
const catalogEntry = {
  id,
  slug: text('slug').notNull(),
  source: catalogSource('source').notNull(),
  /** Null for built-in entries. */
  projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
  /** The branch it was found on. Only repository entries have one. */
  branch: text('branch'),
  sourcePath: text('source_path'),
  /** Changes when the file in the repository changes. */
  contentHash: text('content_hash'),
  name: text('name').notNull(),
  description: text('description').notNull().default(''),
  instructions: text('instructions').notNull().default(''),
  minProjectRole: projectRole('min_project_role'),
  issues: jsonb('issues').$type<string[]>().notNull().default([]),
  createdAt,
}

export const agents = pgTable(
  'agents',
  {
    ...catalogEntry,
    stage: text('stage').notNull(),
    executionTarget: executionTarget('execution_target').notNull().default('local'),
    /** The only tools it may use. An empty list means none. */
    tools: text('tools').array().notNull().default([]),
    model: text('model'),
  },
  (t) => [
    unique('agents_project_id_branch_slug_unique').on(t.projectId, t.branch, t.slug).nullsNotDistinct(),
    check('agents_builtin_has_no_project', sql`(${t.source} = 'builtin') = (${t.projectId} is null)`),
    check('agents_repository_has_branch', sql`(${t.source} = 'repository') = (${t.branch} is not null)`),
  ],
)

export const skills = pgTable('skills', catalogEntry, (t) => [
  unique('skills_project_id_branch_slug_unique').on(t.projectId, t.branch, t.slug).nullsNotDistinct(),
  check('skills_builtin_has_no_project', sql`(${t.source} = 'builtin') = (${t.projectId} is null)`),
  check('skills_repository_has_branch', sql`(${t.source} = 'repository') = (${t.branch} is not null)`),
])

/** Which agents a project uses. */
export const projectAgents = pgTable(
  'project_agents',
  {
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    agentId: uuid('agent_id')
      .notNull()
      .references(() => agents.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(true),
    updatedAt,
  },
  (t) => [primaryKey({ columns: [t.projectId, t.agentId] }), index('project_agents_agent_id_idx').on(t.agentId)],
)

export const workflows = pgTable(
  'workflows',
  {
    id,
    /** Null for the templates that ship with the platform. */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    isDefault: boolean('is_default').notNull().default(false),
    spec: jsonb('spec').$type<WorkflowSpec>().notNull(),
    version: integer('version').notNull().default(1),
    createdAt,
  },
  (t) => [
    index('workflows_project_id_idx').on(t.projectId),
    uniqueIndex('workflows_one_default_per_project')
      .on(t.projectId)
      .where(sql`${t.isDefault}`),
    uniqueIndex('workflows_template_name_unique')
      .on(t.name)
      .where(sql`${t.projectId} is null`),
  ],
)

// Stories, their tasks, and the boards that show them.

export const stories = pgTable(
  'stories',
  {
    id,
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    /** The 42 in DEMO-42. */
    number: integer('number').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: storyStatus('status').notNull().default('draft'),
    priority: storyPriority('priority').notNull().default('medium'),
    assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    labels: text('labels').array().notNull().default([]),
    acceptanceCriteria: jsonb('acceptance_criteria').$type<AcceptanceCriterion[]>().notNull().default([]),
    isBlocked: boolean('is_blocked').notNull().default(false),
    blockedReason: text('blocked_reason'),
    dueDate: date('due_date', { mode: 'string' }),
    /** The order of the cards in a column. A fraction fits between two neighbours, so a move changes one row. */
    rank: doublePrecision('rank').notNull().default(0),
    /** Goes up with every change, so that an edit of an older version can be refused. */
    version: integer('version').notNull().default(1),
    /** The number the next task gets. */
    nextTaskNumber: integer('next_task_number').notNull().default(1),
    createdById: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
    updatedAt,
  },
  (t) => [
    unique('stories_project_id_number_unique').on(t.projectId, t.number),
    index('stories_project_id_status_rank_idx').on(t.projectId, t.status, t.rank),
    index('stories_assignee_id_status_idx').on(t.assigneeId, t.status),
    check('stories_reason_needs_block', sql`${t.isBlocked} or ${t.blockedReason} is null`),
  ],
)

const storyId = uuid('story_id')
  .notNull()
  .references(() => stories.id, { onDelete: 'cascade' })

export const storyTasks = pgTable(
  'story_tasks',
  {
    id,
    storyId,
    number: integer('number').notNull(),
    title: text('title').notNull(),
    description: text('description').notNull().default(''),
    status: taskStatus('status').notNull().default('todo'),
    assigneeId: uuid('assignee_id').references(() => users.id, { onDelete: 'set null' }),
    issue: jsonb('issue').$type<IssueLink>(),
    rank: doublePrecision('rank').notNull().default(0),
    version: integer('version').notNull().default(1),
    createdById: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
    updatedAt,
  },
  (t) => [
    unique('story_tasks_story_id_number_unique').on(t.storyId, t.number),
    index('story_tasks_assignee_id_status_idx').on(t.assigneeId, t.status),
  ],
)

export const projectBoards = pgTable(
  'project_boards',
  {
    id,
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    isDefault: boolean('is_default').notNull().default(false),
    columns: jsonb('columns').$type<BoardColumn[]>().notNull(),
    createdAt,
    updatedAt,
  },
  (t) => [
    index('project_boards_project_id_idx').on(t.projectId),
    uniqueIndex('project_boards_one_default_per_project')
      .on(t.projectId)
      .where(sql`${t.isDefault}`),
  ],
)

/** The issues of another system that a story is linked to. */
export const storyExternalLinks = pgTable(
  'story_external_links',
  {
    storyId,
    provider: issueProvider('provider').notNull(),
    issueId: text('issue_id').notNull(),
    url: text('url').notNull(),
    title: text('title'),
    state: text('state').$type<IssueState>(),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    createdAt,
  },
  (t) => [
    primaryKey({ columns: [t.storyId, t.provider, t.issueId] }),
    index('story_external_links_provider_issue_id_idx').on(t.provider, t.issueId),
  ],
)

/** The history a team sees on a story. */
export const storyActivity = pgTable(
  'story_activity',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    storyId,
    kind: storyActivityKind('kind').notNull(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
    createdAt,
  },
  (t) => [index('story_activity_story_id_created_at_idx').on(t.storyId, t.createdAt)],
)

/**
 * Who changed what. A trigger refuses every update, delete and truncate (migration 0004). The ids have no foreign keys,
 * so that an entry outlives the user, project and target it names.
 */
export const auditLog = pgTable(
  'audit_log',
  {
    id: bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity(),
    orgId: uuid('org_id').notNull(),
    projectId: uuid('project_id'),
    actorId: uuid('actor_id'),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: text('target_id').notNull(),
    before: jsonb('before').$type<Record<string, unknown>>(),
    after: jsonb('after').$type<Record<string, unknown>>(),
    /** The contract checks it, so a new client needs no migration. */
    client: text('client').$type<AuditClient>().notNull(),
    createdAt,
  },
  (t) => [
    index('audit_log_org_id_created_at_idx').on(t.orgId, t.createdAt),
    index('audit_log_project_id_created_at_idx').on(t.projectId, t.createdAt),
    index('audit_log_target_type_target_id_idx').on(t.targetType, t.targetId),
  ],
)

// Runs.

export const runs = pgTable(
  'runs',
  {
    id,
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    storyId: uuid('story_id').references(() => stories.id, { onDelete: 'set null' }),
    taskId: uuid('task_id').references(() => storyTasks.id, { onDelete: 'set null' }),
    workflowId: uuid('workflow_id').references(() => workflows.id, { onDelete: 'set null' }),
    workflowVersion: integer('workflow_version'),
    workflowName: text('workflow_name').notNull(),
    /** The workflow as it was when the run started. */
    specSnapshot: jsonb('spec_snapshot').$type<WorkflowSpec>().notNull(),
    driver: runDriver('driver').notNull(),
    origin: runOrigin('origin').notNull(),
    status: runStatus('status').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    harness: text('harness'),
    model: text('model'),
    /** The VS Code window that picked the run up. */
    clientId: text('client_id'),
    prompt: text('prompt'),
    pendingApproval: jsonb('pending_approval').$type<PendingApproval>(),
    error: text('error'),
    tokensIn: integer('tokens_in').notNull().default(0),
    tokensOut: integer('tokens_out').notNull().default(0),
    createdAt,
    claimedAt: timestamp('claimed_at', { withTimezone: true }),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
    updatedAt,
  },
  (t) => [
    index('runs_project_id_status_idx').on(t.projectId, t.status),
    index('runs_project_id_created_at_idx').on(t.projectId, t.createdAt),
    index('runs_user_id_status_idx').on(t.userId, t.status),
    index('runs_workflow_id_idx').on(t.workflowId),
    index('runs_story_id_idx').on(t.storyId),
    index('runs_task_id_idx').on(t.taskId),
  ],
)

const runId = uuid('run_id')
  .notNull()
  .references(() => runs.id, { onDelete: 'cascade' })

export const runSteps = pgTable(
  'run_steps',
  {
    runId,
    stepId: text('step_id').notNull(),
    seq: integer('seq').notNull(),
    nodeId: text('node_id').notNull(),
    kind: text('kind').$type<NodeKind>().notNull(),
    label: text('label').notNull(),
    status: runStepStatus('status').notNull(),
    agentSlug: text('agent_slug'),
    skills: text('skills').array().notNull().default([]),
    skillsUsed: jsonb('skills_used').$type<SkillUse[]>().notNull().default([]),
    harness: text('harness'),
    model: text('model'),
    plan: text('plan'),
    output: text('output'),
    error: text('error'),
    approval: jsonb('approval').$type<ApprovalDecision>(),
    gatePass: boolean('gate_pass'),
    gateReason: text('gate_reason'),
    changedFiles: text('changed_files').array().notNull().default([]),
    toolCalls: integer('tool_calls'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.runId, t.stepId] })],
)

/** Agent steps handed to a harness: one row for the plan and one for the execution. */
export const stepAssignments = pgTable(
  'step_assignments',
  {
    id,
    runId,
    stepId: text('step_id').notNull(),
    nodeId: text('node_id').notNull(),
    phase: stepPhase('phase').notNull(),
    harness: text('harness').notNull(),
    status: stepAssignmentStatus('status').notNull().default('pending'),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    result: jsonb('result').$type<Record<string, unknown>>(),
    /** The LangGraph interrupt that the result resumes. */
    interruptId: text('interrupt_id'),
    createdAt,
    deliveredAt: timestamp('delivered_at', { withTimezone: true }),
    submittedAt: timestamp('submitted_at', { withTimezone: true }),
  },
  (t) => [
    unique('step_assignments_run_id_step_id_phase_unique').on(t.runId, t.stepId, t.phase),
    index('step_assignments_run_id_status_idx').on(t.runId, t.status),
  ],
)

/** The event log of a run. The contract checks `type`, so a new event type needs no migration. */
export const runEvents = pgTable(
  'run_events',
  {
    runId,
    seq: integer('seq').notNull(),
    at: timestamp('at', { withTimezone: true }).notNull(),
    type: text('type').$type<RunEventType>().notNull(),
    stepId: text('step_id'),
    agentName: text('agent_name'),
    skill: text('skill'),
    tool: text('tool'),
    path: text('path'),
    summary: text('summary'),
    data: jsonb('data').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [primaryKey({ columns: [t.runId, t.seq] })],
)

export const runEvaluations = pgTable(
  'run_evaluations',
  {
    runId,
    stepId: text('step_id').notNull(),
    evaluator: text('evaluator').notNull(),
    score: doublePrecision('score'),
    threshold: doublePrecision('threshold'),
    pass: boolean('pass').notNull(),
    required: boolean('required').notNull(),
    reason: text('reason'),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    details: jsonb('details').$type<Record<string, unknown>>(),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.runId, t.stepId, t.evaluator] })],
)

/** What a run changed since the commit it started from. Each report replaces the one before. */
export const runChanges = pgTable('run_changes', {
  runId: uuid('run_id')
    .primaryKey()
    .references(() => runs.id, { onDelete: 'cascade' }),
  branch: text('branch'),
  baseSha: text('base_sha'),
  headSha: text('head_sha'),
  files: jsonb('files').$type<ChangedFile[]>().notNull().default([]),
  additions: integer('additions').notNull().default(0),
  deletions: integer('deletions').notNull().default(0),
  commits: jsonb('commits').$type<RunCommit[]>().notNull().default([]),
  patch: text('patch'),
  patchTruncated: boolean('patch_truncated').notNull().default(false),
  updatedAt,
})

export const runFeedback = pgTable(
  'run_feedback',
  {
    runId,
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    rating: smallint('rating').$type<RunRating>().notNull(),
    comment: text('comment'),
    createdAt,
    updatedAt,
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.userId] }),
    index('run_feedback_user_id_idx').on(t.userId),
    check('run_feedback_rating', sql`${t.rating} in (1, -1)`),
  ],
)
