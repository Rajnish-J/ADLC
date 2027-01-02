// The Postgres schema. After a change, run `npm run db:generate -w @adlc/api` and commit the new migration.
// The enum values come from @adlc/contracts, so the database and the API contract always agree.
import type { CodeFacts } from '@adlc/code'
import {
  ACCESS_TOKEN_KINDS,
  AI_PROVIDER_KINDS,
  CATALOG_SOURCES,
  CHAT_ROLES,
  CODE_CERTAINTIES,
  CODE_EDGE_KINDS,
  CODE_INDEX_STATUSES,
  CODE_INDEX_TRIGGERS,
  CODE_SYMBOL_KINDS,
  COMPUTER_PLATFORMS,
  CONTEXT_CHOICES,
  CONTEXT_PURPOSES,
  DEBUG_SESSION_STATUSES,
  DEBUG_TRIGGERS,
  EMBEDDING_DIMENSIONS,
  ENVIRONMENT_STATUSES,
  EXECUTION_TARGETS,
  GIT_CONNECTION_KINDS,
  GIT_PROVIDERS,
  GITHUB_ACCESS_KINDS,
  GITHUB_ACCOUNT_TYPES,
  GITHUB_REPOSITORY_SELECTIONS,
  ISSUE_PROVIDERS,
  MCP_TRANSPORTS,
  MEMORY_KINDS,
  MEMORY_SCOPES,
  MEMORY_SOURCES,
  NOTIFICATION_KINDS,
  MEMORY_STATUSES,
  OAUTH_PROVIDERS,
  ORG_ROLES,
  PROJECT_ROLES,
  REPO_ENTRY_TYPES,
  REPO_FILE_STATUSES,
  REPO_STATUSES,
  REPO_SYNC_STATUSES,
  REPO_SYNC_TRIGGERS,
  RUN_DRIVERS,
  RUN_ORIGINS,
  RUN_PURPOSES,
  RUN_STATUSES,
  RUN_STEP_STATUSES,
  STEP_ASSIGNMENT_STATUSES,
  STEP_PHASES,
  STORY_ACTIVITY_KINDS,
  STORY_PRIORITIES,
  STORY_STATUSES,
  TASK_STATUSES,
  type AcceptanceCriterion,
  type AnyRule,
  type ApprovalDecision,
  type ArtifactKind,
  type AuditClient,
  type Benchmark,
  type BenchmarkStatus,
  type BenchmarkTry,
  type BenchmarkTryStatus,
  type BoardColumn,
  type Cause,
  type ChangedFile,
  type ChatAssistant,
  type ChatAttachment,
  type ChatMode,
  type ChatRating,
  type ChatToolCall,
  type CheckItem,
  type CodeIndexStats,
  type CodeLanguage,
  type CodeProblem,
  type ContextPackage,
  type ContextPiece,
  type ContextSearch,
  type DiagnosisVerdict,
  type DraftKind,
  type DraftResult,
  type DraftStatus,
  type EvidenceRef,
  type FileRef,
  type IssueLink,
  type IssueState,
  type NoAiReason,
  type NodeKind,
  type PendingApproval,
  type PersonalMemory,
  type PolicyException,
  type PolicyFinding,
  type PolicyHow,
  type PolicyLayer,
  type PolicyOutcome,
  type PolicyResult,
  type PolicyRule,
  type RepoSyncStats,
  type RunCommit,
  type RunEventType,
  type RunRating,
  type RunningService,
  type SkillUse,
  type TestResult,
  type TestRunner,
  type WebSearchProvider,
  type WorkflowSpec,
} from '@adlc/contracts'
import { sql } from 'drizzle-orm'
import {
  type AnyPgColumn,
  bigint,
  boolean,
  check,
  customType,
  date,
  doublePrecision,
  foreignKey,
  halfvec,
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
  vector,
} from 'drizzle-orm/pg-core'

export const orgRole = pgEnum('org_role', ORG_ROLES)
export const projectRole = pgEnum('project_role', PROJECT_ROLES)
export const oauthProvider = pgEnum('oauth_provider', OAUTH_PROVIDERS)
export const aiProviderKind = pgEnum('ai_provider_kind', AI_PROVIDER_KINDS)
/** `http`: the API calls it. `stdio`: a command that only VS Code starts. */
export const mcpTransport = pgEnum('mcp_transport', MCP_TRANSPORTS)
export const catalogSource = pgEnum('catalog_source', CATALOG_SOURCES)
export const executionTarget = pgEnum('execution_target', EXECUTION_TARGETS)
export const runStatus = pgEnum('run_status', RUN_STATUSES)
export const runOrigin = pgEnum('run_origin', RUN_ORIGINS)
export const runPurpose = pgEnum('run_purpose', RUN_PURPOSES)
export const runDriver = pgEnum('run_driver', RUN_DRIVERS)
export const runStepStatus = pgEnum('run_step_status', RUN_STEP_STATUSES)
export const stepPhase = pgEnum('step_phase', STEP_PHASES)
export const stepAssignmentStatus = pgEnum('step_assignment_status', STEP_ASSIGNMENT_STATUSES)
export const debugSessionStatus = pgEnum('debug_session_status', DEBUG_SESSION_STATUSES)
export const debugTrigger = pgEnum('debug_trigger', DEBUG_TRIGGERS)
export const computerPlatform = pgEnum('computer_platform', COMPUTER_PLATFORMS)
export const environmentStatus = pgEnum('environment_status', ENVIRONMENT_STATUSES)
export const storyStatus = pgEnum('story_status', STORY_STATUSES)
export const storyPriority = pgEnum('story_priority', STORY_PRIORITIES)
export const taskStatus = pgEnum('task_status', TASK_STATUSES)
export const issueProvider = pgEnum('issue_provider', ISSUE_PROVIDERS)
export const storyActivityKind = pgEnum('story_activity_kind', STORY_ACTIVITY_KINDS)
export const chatRole = pgEnum('chat_role', CHAT_ROLES)
export const memoryScope = pgEnum('memory_scope', MEMORY_SCOPES)
export const memoryKind = pgEnum('memory_kind', MEMORY_KINDS)
export const memoryStatus = pgEnum('memory_status', MEMORY_STATUSES)
export const memorySource = pgEnum('memory_source', MEMORY_SOURCES)
export const notificationKind = pgEnum('notification_kind', NOTIFICATION_KINDS)
export const gitProvider = pgEnum('git_provider', GIT_PROVIDERS)
export const gitConnectionKind = pgEnum('git_connection_kind', GIT_CONNECTION_KINDS)
export const githubAccessKind = pgEnum('github_access_kind', GITHUB_ACCESS_KINDS)
export const githubAccountType = pgEnum('github_account_type', GITHUB_ACCOUNT_TYPES)
export const githubRepositorySelection = pgEnum('github_repository_selection', GITHUB_REPOSITORY_SELECTIONS)
export const repoStatus = pgEnum('repo_status', REPO_STATUSES)
export const repoSyncStatus = pgEnum('repo_sync_status', REPO_SYNC_STATUSES)
export const repoSyncTrigger = pgEnum('repo_sync_trigger', REPO_SYNC_TRIGGERS)
export const repoEntryType = pgEnum('repo_entry_type', REPO_ENTRY_TYPES)
export const repoFileStatus = pgEnum('repo_file_status', REPO_FILE_STATUSES)
export const codeSymbolKind = pgEnum('code_symbol_kind', CODE_SYMBOL_KINDS)
export const codeEdgeKind = pgEnum('code_edge_kind', CODE_EDGE_KINDS)
export const codeCertainty = pgEnum('code_certainty', CODE_CERTAINTIES)
export const codeIndexStatus = pgEnum('code_index_status', CODE_INDEX_STATUSES)
export const codeIndexTrigger = pgEnum('code_index_trigger', CODE_INDEX_TRIGGERS)
export const contextPurpose = pgEnum('context_purpose', CONTEXT_PURPOSES)
export const contextChoice = pgEnum('context_choice', CONTEXT_CHOICES)

/** Postgres full-text search terms. Drizzle has no built-in type for it. */
const tsvector = customType<{ data: string }>({ dataType: () => 'tsvector' })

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

/** People whose verified email is at one of these domains may sign up. Subdomains do not count. */
export const organizationEmailDomains = pgTable(
  'organization_email_domains',
  {
    /** Always lowercase. A domain belongs to one organization, so a new user always has exactly one place to go. */
    domain: text('domain').primaryKey(),
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    createdAt,
  },
  (t) => [
    index('organization_email_domains_org_id_idx').on(t.orgId),
    check('organization_email_domains_lowercase', sql`${t.domain} = lower(${t.domain})`),
  ],
)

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
    /** What the clients saved for this person. */
    preferences: jsonb('preferences').$type<Record<string, unknown>>().notNull().default({}),
    /** Set when the account is deleted. The row stays for the audit log, and queries for active users must skip it. */
    deletedAt: timestamp('deleted_at', { withTimezone: true }),
    createdAt,
  },
  (t) => [check('users_email_lowercase', sql`${t.email} = lower(${t.email})`)],
)

/** Lets one address sign up, with the role the invitation gives. */
export const invitations = pgTable(
  'invitations',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Always lowercase. */
    email: text('email').notNull(),
    orgRole: orgRole('org_role').notNull().default('member'),
    /** Null once the inviter is gone. */
    invitedBy: uuid('invited_by').references(() => users.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    acceptedAt: timestamp('accepted_at', { withTimezone: true }),
    createdAt,
  },
  (t) => [
    // An expired invitation counts as open: renew it instead of adding a second one.
    uniqueIndex('invitations_open_email_unique')
      .on(t.email)
      .where(sql`${t.acceptedAt} is null`),
    index('invitations_org_id_idx').on(t.orgId),
    check('invitations_email_lowercase', sql`${t.email} = lower(${t.email})`),
  ],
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
    unique('oauth_identities_user_id_provider_unique').on(t.userId, t.provider),
    check('oauth_identities_email_lowercase', sql`${t.email} = lower(${t.email})`),
  ],
)

/** One row per signed-in browser (ADR 0006, Web sessions). */
export const sessions = pgTable(
  'sessions',
  {
    /** The SHA-256 of the session id, so a leak of this table yields no live session. */
    id: text('id').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    createdAt,
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [index('sessions_user_id_idx').on(table.userId)],
)

export const accessTokenKind = pgEnum('access_token_kind', ACCESS_TOKEN_KINDS)

/** Personal access tokens (ADR 0006, Other clients and modes). Revoked ones stay, expired ones too. */
export const personalAccessTokens = pgTable(
  'personal_access_tokens',
  {
    id,
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: accessTokenKind('kind').notNull().default('token'),
    name: text('name').notNull(),
    /** The SHA-256 of the token, so a leak of this table yields no usable token. */
    tokenHash: text('token_hash').notNull().unique(),
    /** The token's first characters, to tell tokens apart. */
    hint: text('hint').notNull(),
    createdAt,
    /** Null for VS Code on a computer, which stays signed in until somebody ends it. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
  },
  (table) => [
    index('personal_access_tokens_user_id_idx').on(table.userId),
    check('personal_access_tokens_expires', sql`${table.expiresAt} is not null or ${table.kind} = 'computer'`),
  ],
)

/** Codes that sign VS Code in once, a few minutes after the yes of the person in the web app (#237). Used ones are deleted. */
export const computerSignInCodes = pgTable(
  'computer_sign_in_codes',
  {
    /** The SHA-256 of the code. */
    codeHash: text('code_hash').primaryKey(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** The SHA-256 of a secret that only the window knows that asked. */
    challenge: text('challenge').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => [index('computer_sign_in_codes_user_id_idx').on(table.userId)],
)

/**
 * What the platform tells a person about their own account: a new personal access token, an identity linked at
 * sign-in (ADR 0006; #135). Written in the transaction of the change. `data` never holds a token or its hash.
 */
export const notifications = pgTable(
  'notifications',
  {
    id,
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: notificationKind('kind').notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    createdAt,
    readAt: timestamp('read_at', { withTimezone: true }),
  },
  (t) => [index('notifications_user_id_created_at_idx').on(t.userId, t.createdAt)],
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
    /** A try of a benchmark is left out of scorecards and of every list of work. */
    purpose: runPurpose('purpose').notNull().default('work'),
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
    /** The run it tries again from. */
    parentRunId: uuid('parent_run_id').references((): AnyPgColumn => runs.id, { onDelete: 'set null' }),
    fromStepId: text('from_step_id'),
    retryInstruction: text('retry_instruction'),
    /** It waits at its start until the check of the environment passes. Decided when the run is made. */
    environmentCheck: boolean('environment_check').notNull().default(false),
  },
  (t) => [
    index('runs_parent_run_id_idx').on(t.parentRunId),
    index('runs_project_id_status_idx').on(t.projectId, t.status),
    index('runs_project_id_created_at_idx').on(t.projectId, t.createdAt),
    index('runs_user_id_status_idx').on(t.userId, t.status),
    // The scorecards read the runs of a time span by the day they ended.
    index('runs_project_id_purpose_finished_at_idx').on(t.projectId, t.purpose, t.finishedAt),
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
    /** Stands for the instructions that the agent had. Null in runs from before it was kept. */
    agentVersion: text('agent_version'),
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
    /** The run that did the step, when this one took it over. It stays when that run is deleted. */
    takenFromRunId: uuid('taken_from_run_id'),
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

/** The VS Code windows that are open. A window says that it is there every 15 seconds, with the harnesses it has. */
export const harnessWindows = pgTable(
  'harness_windows',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    clientId: text('client_id').notNull(),
    harnesses: text('harnesses').array().notNull(),
    /** What its extension can do that an older one cannot, for example check the rules of a run. */
    features: text('features').array().notNull().default([]),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.clientId] })],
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
    /** What the sender of evidence calls the event. Sending it again adds nothing. Null for what the platform wrote. */
    evidenceId: uuid('evidence_id'),
  },
  (t) => [
    primaryKey({ columns: [t.runId, t.seq] }),
    uniqueIndex('run_events_run_id_evidence_id_unique')
      .on(t.runId, t.evidenceId)
      .where(sql`${t.evidenceId} is not null`),
    // How long runs waited for people, without reading all that happened in them.
    index('run_events_waiting_idx')
      .on(t.runId, t.seq)
      .where(sql`${t.type} in ('approval.requested', 'approval.decided')`),
  ],
)

/** Long content of an event, for example the output of a command. The sweeper deletes it at its end date. */
export const runArtifacts = pgTable(
  'run_artifacts',
  {
    id,
    runId: uuid('run_id').notNull(),
    seq: integer('seq').notNull(),
    kind: text('kind').$type<ArtifactKind>().notNull(),
    content: text('content').notNull(),
    /** The bytes of the content. */
    size: integer('size').notNull(),
    /** The SHA-256 of the content, in hex. */
    hash: text('hash').notNull(),
    truncated: boolean('truncated').notNull(),
    createdAt,
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (t) => [
    foreignKey({
      name: 'run_artifacts_run_id_seq_run_events_fk',
      columns: [t.runId, t.seq],
      foreignColumns: [runEvents.runId, runEvents.seq],
    }).onDelete('cascade'),
    uniqueIndex('run_artifacts_run_id_seq_unique').on(t.runId, t.seq),
    index('run_artifacts_expires_at_idx').on(t.expiresAt),
  ],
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

/** What changed in the folder of a run since it began there. Each report replaces the one before. */
export const runChanges = pgTable(
  'run_changes',
  {
    runId: uuid('run_id')
      .primaryKey()
      .references(() => runs.id, { onDelete: 'cascade' }),
    branch: text('branch'),
    baseSha: text('base_sha'),
    headSha: text('head_sha'),
    files: jsonb('files').$type<ChangedFile[]>().notNull().default([]),
    filesTruncated: boolean('files_truncated').notNull().default(false),
    additions: integer('additions').notNull().default(0),
    deletions: integer('deletions').notNull().default(0),
    commits: jsonb('commits').$type<RunCommit[]>().notNull().default([]),
    patch: text('patch'),
    patchTruncated: boolean('patch_truncated').notNull().default(false),
    /** The sweeper deletes the patch then, and leaves the date. */
    patchExpiresAt: timestamp('patch_expires_at', { withTimezone: true }),
    updatedAt,
  },
  (t) => [
    index('run_changes_patch_expires_at_idx')
      .on(t.patchExpiresAt)
      .where(sql`${t.patch} is not null`),
  ],
)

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

// Debugging. The text of a failure is evidence: whoever writes it sets `expiresAt`, and what holds it is deleted then.

/** One run of a test command. The sender makes the id, so that a report sent again adds nothing. */
export const testRuns = pgTable(
  'test_runs',
  {
    id: uuid('id').primaryKey(),
    runId,
    stepId: text('step_id'),
    runner: text('runner').$type<TestRunner>().notNull(),
    name: text('name').notNull(),
    command: text('command'),
    commitSha: text('commit_sha'),
    /** Stands for every file as it was. Two test runs with the same one ran on the same code. */
    treeHash: text('tree_hash'),
    passed: integer('passed').notNull().default(0),
    failed: integer('failed').notNull().default(0),
    skipped: integer('skipped').notNull().default(0),
    broken: integer('broken').notNull().default(0),
    exitCode: integer('exit_code'),
    problem: text('problem'),
    /** Whether the project's health address answered after the tests. */
    isHealthy: boolean('is_healthy'),
    isPartial: boolean('is_partial').notNull().default(false),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull(),
    finishedAt: timestamp('finished_at', { withTimezone: true }).notNull(),
    createdAt,
    /** When `command` and the errors of its results are deleted. Null when there are none. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (t) => [
    index('test_runs_run_id_started_at_idx').on(t.runId, t.startedAt),
    index('test_runs_expires_at_idx')
      .on(t.expiresAt)
      .where(sql`${t.expiresAt} is not null`),
  ],
)

/** One test of a test run, or a file that could not be loaded. */
export const testResults = pgTable(
  'test_results',
  {
    testRunId: uuid('test_run_id')
      .notNull()
      .references(() => testRuns.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    name: text('name'),
    file: text('file'),
    line: integer('line'),
    status: text('status').$type<TestResult>().notNull(),
    durationMs: integer('duration_ms'),
    retries: integer('retries').notNull().default(0),
    error: text('error'),
    stack: text('stack'),
    signature: text('signature'),
  },
  (t) => [
    primaryKey({ columns: [t.testRunId, t.seq] }),
    index('test_results_signature_idx')
      .on(t.signature)
      .where(sql`${t.signature} is not null`),
  ],
)

/** One investigation of a failure. */
export const debugSessions = pgTable(
  'debug_sessions',
  {
    id,
    runId,
    stepId: text('step_id'),
    testRunId: uuid('test_run_id').references(() => testRuns.id, { onDelete: 'set null' }),
    trigger: debugTrigger('trigger').notNull(),
    status: debugSessionStatus('status').notNull().default('collecting'),
    startedBy: uuid('started_by').references(() => users.id, { onDelete: 'set null' }),
    closedBy: uuid('closed_by').references(() => users.id, { onDelete: 'set null' }),
    closedAt: timestamp('closed_at', { withTimezone: true }),
    resolution: text('resolution'),
    createdAt,
    updatedAt,
  },
  (t) => [
    index('debug_sessions_run_id_created_at_idx').on(t.runId, t.createdAt),
    index('debug_sessions_test_run_id_idx').on(t.testRunId),
    // The ones that a restart may have left behind.
    index('debug_sessions_open_idx')
      .on(t.updatedAt)
      .where(sql`${t.status} in ('collecting', 'diagnosing')`),
  ],
)

/** What was found out in a session. Asking again adds a version. */
export const diagnoses = pgTable(
  'diagnoses',
  {
    id,
    sessionId: uuid('session_id')
      .notNull()
      .references(() => debugSessions.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    timeline: jsonb('timeline').$type<EvidenceRef[]>().notNull(),
    causes: jsonb('causes').$type<Cause[]>().notNull(),
    model: text('model'),
    noAiReason: text('no_ai_reason').$type<NoAiReason>(),
    tokensIn: integer('tokens_in'),
    tokensOut: integer('tokens_out'),
    verdict: text('verdict').$type<DiagnosisVerdict>(),
    rightCause: integer('right_cause'),
    ratedBy: uuid('rated_by').references(() => users.id, { onDelete: 'set null' }),
    ratedAt: timestamp('rated_at', { withTimezone: true }),
    createdAt,
    /** When it is deleted, because it quotes output and logs. Null when it quotes none. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
  },
  (t) => [
    unique('diagnoses_session_id_version_unique').on(t.sessionId, t.version),
    index('diagnoses_expires_at_idx')
      .on(t.expiresAt)
      .where(sql`${t.expiresAt} is not null`),
    check('diagnoses_model_or_reason', sql`(${t.model} is null) <> (${t.noAiReason} is null)`),
  ],
)

// Rules and guidelines (ADR 0013). The rule about secrets is in the code and not here.

/** Null for what belongs to the project, and else the person whose runs it is for. */
const ofPerson = () => uuid('user_id').references(() => users.id, { onDelete: 'cascade' })
const ofProject = () =>
  uuid('project_id')
    .notNull()
    .references(() => projects.id, { onDelete: 'cascade' })
const byPerson = (name: string) => uuid(name).references(() => users.id, { onDelete: 'set null' })

/** The rules of a project, or of a person in a project. A project without a row has the default ones. */
export const policies = pgTable(
  'policies',
  {
    id,
    projectId: ofProject(),
    userId: ofPerson(),
    rules: jsonb('rules').$type<PolicyRule[]>().notNull(),
    version: integer('version').notNull().default(1),
    updatedBy: byPerson('updated_by'),
    createdAt,
    updatedAt,
  },
  (t) => [
    unique('policies_project_id_user_id_unique').on(t.projectId, t.userId).nullsNotDistinct(),
    index('policies_user_id_idx').on(t.userId),
  ],
)

/** Text that agents get with every step. */
export const guidelines = pgTable(
  'guidelines',
  {
    id,
    projectId: ofProject(),
    userId: ofPerson(),
    text: text('text').notNull(),
    version: integer('version').notNull().default(1),
    updatedBy: byPerson('updated_by'),
    createdAt,
    updatedAt,
  },
  (t) => [
    unique('guidelines_project_id_user_id_unique').on(t.projectId, t.userId).nullsNotDistinct(),
    index('guidelines_user_id_idx').on(t.userId),
  ],
)

/** What one rule said about one step. It keeps the rule as it was then. */
export const policyResults = pgTable(
  'policy_results',
  {
    id,
    runId,
    /** Null for a check of the whole run at its end. */
    stepId: text('step_id'),
    ruleId: uuid('rule_id').notNull(),
    layer: text('layer').$type<PolicyLayer>().notNull(),
    rule: jsonb('rule').$type<AnyRule>().notNull(),
    version: integer('version').notNull(),
    outcome: text('outcome').$type<PolicyOutcome>().notNull(),
    how: text('how').$type<PolicyHow>().notNull(),
    findings: jsonb('findings').$type<PolicyFinding[]>().notNull().default([]),
    count: integer('count').notNull().default(0),
    reason: text('reason'),
    decision: text('decision').$type<NonNullable<PolicyResult['decision']>>(),
    decidedBy: byPerson('decided_by'),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    createdAt,
  },
  (t) => [
    // Checking a step again replaces what was said of it.
    unique('policy_results_run_id_step_id_rule_id_how_unique')
      .on(t.runId, t.stepId, t.ruleId, t.how)
      .nullsNotDistinct(),
  ],
)

export const policyExceptions = pgTable(
  'policy_exceptions',
  {
    id,
    projectId: ofProject(),
    ruleId: uuid('rule_id').notNull(),
    kind: text('kind').$type<PolicyException['kind']>().notNull(),
    path: text('path').notNull(),
    fingerprint: text('fingerprint'),
    reason: text('reason').notNull(),
    createdBy: byPerson('created_by'),
    createdAt,
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    endedBy: byPerson('ended_by'),
  },
  (t) => [
    index('policy_exceptions_project_id_created_at_idx').on(t.projectId, t.createdAt),
    check('policy_exceptions_secret_is_named', sql`${t.kind} <> 'secrets' or ${t.fingerprint} is not null`),
  ],
)

// Benchmarks (ADR 0013).

export const benchmarkTasks = pgTable(
  'benchmark_tasks',
  {
    id,
    projectId: ofProject(),
    title: text('title').notNull(),
    text: text('text').notNull(),
    startCommit: text('start_commit').notNull(),
    solutionCommit: text('solution_commit').notNull(),
    testFiles: text('test_files').array().notNull().default([]),
    /** What makes the folder of a try ready, before the agent starts. */
    prepare: text('prepare').array().notNull().default([]),
    commands: text('commands').array().notNull(),
    version: integer('version').notNull().default(1),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull(),
    createdBy: byPerson('created_by'),
    createdAt,
    updatedAt,
    archivedAt: timestamp('archived_at', { withTimezone: true }),
  },
  (t) => [index('benchmark_tasks_project_id_created_at_idx').on(t.projectId, t.createdAt)],
)

export const benchmarks = pgTable(
  'benchmarks',
  {
    id,
    projectId: ofProject(),
    name: text('name').notNull(),
    status: text('status').$type<BenchmarkStatus>().notNull().default('waiting'),
    tries: smallint('tries').notNull(),
    withJudge: boolean('with_judge').notNull().default(false),
    /** The tasks as they were when it was made. */
    tasks: jsonb('tasks').$type<Benchmark['tasks']>().notNull(),
    createdBy: byPerson('created_by'),
    /** The VS Code window that works on it, and when it said so last. */
    clientId: text('client_id'),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
    createdAt,
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [index('benchmarks_project_id_created_at_idx').on(t.projectId, t.createdAt)],
)

export const benchmarkSetups = pgTable(
  'benchmark_setups',
  {
    id,
    benchmarkId: uuid('benchmark_id')
      .notNull()
      .references(() => benchmarks.id, { onDelete: 'cascade' }),
    seq: smallint('seq').notNull(),
    label: text('label').notNull(),
    harness: text('harness').notNull(),
    workflowId: uuid('workflow_id').references(() => workflows.id, { onDelete: 'set null' }),
    workflowName: text('workflow_name').notNull(),
    workflowVersion: integer('workflow_version').notNull(),
    agentsHash: text('agents_hash').notNull(),
    model: text('model'),
  },
  (t) => [
    unique('benchmark_setups_benchmark_id_seq_unique').on(t.benchmarkId, t.seq),
    index('benchmark_setups_workflow_id_idx').on(t.workflowId),
  ],
)

export const benchmarkTries = pgTable(
  'benchmark_tries',
  {
    id,
    benchmarkId: uuid('benchmark_id')
      .notNull()
      .references(() => benchmarks.id, { onDelete: 'cascade' }),
    /** A task of the benchmark, as in its `tasks`. The task itself may be gone. */
    taskId: uuid('task_id').notNull(),
    setupId: uuid('setup_id')
      .notNull()
      .references(() => benchmarkSetups.id, { onDelete: 'cascade' }),
    number: smallint('number').notNull(),
    /** The order in which they run. */
    seq: integer('seq').notNull(),
    status: text('status').$type<BenchmarkTryStatus>().notNull().default('waiting'),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    reason: text('reason'),
    judge: jsonb('judge').$type<NonNullable<BenchmarkTry['judge']>>(),
    workingMs: integer('working_ms'),
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    unique('benchmark_tries_one_of_each').on(t.benchmarkId, t.taskId, t.setupId, t.number),
    unique('benchmark_tries_benchmark_id_seq_unique').on(t.benchmarkId, t.seq),
    unique('benchmark_tries_run_id_unique').on(t.runId),
    index('benchmark_tries_setup_id_idx').on(t.setupId),
  ],
)

// Memory.

/**
 * What a team and its agents learn about a story or a project. `embedding` holds the vector of the title and content
 * for semantic search, and `search` the terms for keyword search when no embedding model is configured.
 */
export const memoryItems = pgTable(
  'memory_items',
  {
    id,
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    scope: memoryScope('scope').notNull(),
    /** The story of a story item, or the story a project item came from. */
    storyId: uuid('story_id').references(() => stories.id, { onDelete: 'set null' }),
    kind: memoryKind('kind').notNull().default('note'),
    status: memoryStatus('status').notNull().default('accepted'),
    title: text('title').notNull(),
    content: text('content').notNull().default(''),
    tags: text('tags').array().notNull().default([]),
    /** A pinned project item is always given to agents. */
    pinned: boolean('pinned').notNull().default(false),
    fileRefs: jsonb('file_refs').$type<FileRef[]>().notNull().default([]),
    source: memorySource('source').notNull().default('manual'),
    /** What a captured item was captured from. Capturing the same thing again changes nothing. */
    sourceRef: text('source_ref'),
    promotedFromId: uuid('promoted_from_id').references((): AnyPgColumn => memoryItems.id, { onDelete: 'set null' }),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    createdById: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    decidedById: uuid('decided_by').references(() => users.id, { onDelete: 'set null' }),
    decidedAt: timestamp('decided_at', { withTimezone: true }),
    decisionComment: text('decision_comment'),
    /** Its size is EMBEDDING_DIMENSIONS in @adlc/contracts. Changing it needs a migration and a new embedding of every item. */
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    /** The model that wrote the vector. Another model makes the vector stale. */
    embeddingModel: text('embedding_model'),
    /** A hash of what was embedded. A different hash makes the vector stale. */
    embeddingHash: text('embedding_hash'),
    embeddedAt: timestamp('embedded_at', { withTimezone: true }),
    search: tsvector('search').generatedAlwaysAs(
      sql`to_tsvector('english', coalesce("title", '') || ' ' || coalesce("content", ''))`,
    ),
    createdAt,
    updatedAt,
  },
  (t) => [
    index('memory_items_project_id_scope_status_idx').on(t.projectId, t.scope, t.status),
    index('memory_items_story_id_idx').on(t.storyId),
    index('memory_items_run_id_idx').on(t.runId),
    index('memory_items_search_idx').using('gin', t.search),
    index('memory_items_embedding_idx').using('hnsw', t.embedding.op('vector_cosine_ops')),
    uniqueIndex('memory_items_project_id_source_source_ref_unique')
      .on(t.projectId, t.source, t.sourceRef)
      .where(sql`${t.sourceRef} is not null`),
    check(
      'memory_items_embedding_complete',
      sql`(${t.embedding} is null) = (${t.embeddingModel} is null)
        and (${t.embedding} is null) = (${t.embeddingHash} is null)
        and (${t.embedding} is null) = (${t.embeddedAt} is null)`,
    ),
  ],
)

// Chat.

/** The AI providers that organization admins added (ADR 0016). The one of the AI_* settings has no row. */
export const aiProviders = pgTable(
  'ai_providers',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    kind: aiProviderKind('kind').notNull(),
    baseUrl: text('base_url').notNull(),
    keyEnc: text('key_enc').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    extraModels: jsonb('extra_models').$type<string[]>().notNull().default([]),
    /** What the provider listed when it was last tested with success. */
    foundModels: jsonb('found_models').$type<string[]>().notNull().default([]),
    testedAt: timestamp('tested_at', { withTimezone: true }),
    /** Why the last test failed. Null when it worked, or without a test. */
    testProblem: text('test_problem'),
    createdById: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
    updatedAt,
  },
  (t) => [
    uniqueIndex('ai_providers_org_id_name_unique').on(t.orgId, sql`lower(${t.name})`),
    check('ai_providers_key_encrypted', sql`${t.keyEnc} like 'v2:%'`),
  ],
)

/** A tool under the names that its server gave it. */
export interface FoundMcpTool {
  name: string
  title: string | null
  description: string
  readOnly: boolean
  /** The test before did not find it. */
  isNew?: boolean
}

/** The MCP servers that ADLC connects to (ADR 0017). */
export const mcpServers = pgTable(
  'mcp_servers',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** Made of the name, for the names of its tools. Two servers never share one. */
    slug: text('slug').notNull(),
    transport: mcpTransport('transport').notNull(),
    url: text('url'),
    /** The headers with the credentials, as JSON. Null without any. */
    credentialsEnc: text('credentials_enc'),
    /** The names of those headers, to show them without decrypting. */
    credentialHeaders: jsonb('credential_headers').$type<string[]>().notNull().default([]),
    command: text('command'),
    args: jsonb('args').$type<string[]>().notNull().default([]),
    /** Never their values: those stay on the computer of each person. */
    envNames: jsonb('env_names').$type<string[]>().notNull().default([]),
    enabled: boolean('enabled').notNull().default(true),
    /** What it listed when it was last tested with success, under the names that the server gave. */
    foundTools: jsonb('found_tools').$type<FoundMcpTool[]>().notNull().default([]),
    testedAt: timestamp('tested_at', { withTimezone: true }),
    /** Why the last test failed. Null when it worked, or without a test. */
    testProblem: text('test_problem'),
    createdById: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
    updatedAt,
  },
  (t) => [
    uniqueIndex('mcp_servers_org_id_slug_unique').on(t.orgId, t.slug),
    check('mcp_servers_credentials_encrypted', sql`${t.credentialsEnc} like 'v2:%'`),
    check(
      'mcp_servers_transport_fields',
      sql`case ${t.transport} when 'http' then ${t.url} is not null and ${t.command} is null else ${t.command} is not null and ${t.url} is null and ${t.credentialsEnc} is null end`,
    ),
  ],
)

/** The tools that organization admins switched off. A tool without a row is on. */
export const disabledTools = pgTable(
  'disabled_tools',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    /** Null for a tool of the platform itself. */
    serverId: uuid('server_id').references(() => mcpServers.id, { onDelete: 'cascade' }),
    /** The name that the server gave it, which stays when an admin renames the server. */
    tool: text('tool').notNull(),
    disabledById: uuid('disabled_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
  },
  (t) => [unique('disabled_tools_org_id_server_id_tool_unique').on(t.orgId, t.serverId, t.tool).nullsNotDistinct()],
)

/** Whether the assistants of an organization may read the web. Without a row they may not. */
export const webAccess = pgTable(
  'web_access',
  {
    orgId: uuid('org_id')
      .primaryKey()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    enabled: boolean('enabled').notNull().default(false),
    /** Empty: all of the public internet. */
    allowedDomains: jsonb('allowed_domains').$type<string[]>().notNull().default([]),
    searchProvider: text('search_provider').$type<WebSearchProvider>(),
    searchKeyEnc: text('search_key_enc'),
    updatedById: uuid('updated_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
    updatedAt,
  },
  (t) => [
    check('web_access_search_key_encrypted', sql`${t.searchKeyEnc} like 'v2:%'`),
    check('web_access_search_complete', sql`(${t.searchProvider} is null) = (${t.searchKeyEnc} is null)`),
  ],
)

/** A conversation with the assistants, private to the person who started it (`sessions` is the sign-in table). */
export const chatSessions = pgTable(
  'chat_sessions',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    /** When the chat moved to this project. What was said before is not about it. Null when it never moved. */
    projectSince: timestamp('project_since', { withTimezone: true }),
    title: text('title').notNull(),
    /** Text, not an enum, so that a new assistant needs no migration. */
    assistant: text('assistant').$type<ChatAssistant>().notNull().default('default'),
    model: text('model'),
    mode: text('mode').$type<ChatMode>().notNull().default('normal'),
    /** Checked again for every message: the person may no longer see them, and they may be gone. */
    attachments: jsonb('attachments').$type<ChatAttachment[]>().notNull().default([]),
    /** Whether only the tools that a message needs are offered when there are many. */
    selectTools: boolean('select_tools').notNull().default(true),
    createdAt,
    updatedAt,
    archivedAt: timestamp('archived_at', { withTimezone: true }),
    pinnedAt: timestamp('pinned_at', { withTimezone: true }),
  },
  (t) => [index('chat_sessions_user_id_updated_at_idx').on(t.userId, t.updatedAt)],
)

export const chatMessages = pgTable(
  'chat_messages',
  {
    id,
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    seq: integer('seq').notNull(),
    role: chatRole('role').notNull(),
    content: text('content').notNull(),
    toolCalls: jsonb('tool_calls').$type<ChatToolCall[]>().notNull().default([]),
    toolCallId: text('tool_call_id'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>(),
    createdAt,
  },
  (t) => [
    uniqueIndex('chat_messages_session_id_seq_unique').on(t.sessionId, t.seq),
    check('chat_messages_tool_call_id', sql`(${t.role} = 'tool') = (${t.toolCallId} is not null)`),
  ],
)

/** What a person thinks of an answer in their chat. The note is given to the following answers of that chat. */
export const chatRatings = pgTable(
  'chat_ratings',
  {
    messageId: uuid('message_id')
      .primaryKey()
      .references(() => chatMessages.id, { onDelete: 'cascade' }),
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    rating: text('rating').$type<ChatRating['rating']>().notNull(),
    note: text('note'),
    createdAt,
    updatedAt,
  },
  (t) => [
    index('chat_ratings_session_id_updated_at_idx').on(t.sessionId, t.updatedAt),
    check('chat_ratings_up_or_down', sql`${t.rating} = 'down' or (${t.rating} = 'up' and ${t.note} is null)`),
  ],
)

/**
 * What assistants remember for one person. Apart from memory_items, so that nothing that reads the memory of a project
 * can reach it.
 */
export const personalMemories = pgTable(
  'personal_memories',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The one chat it is used in, and goes with. Null when it is for all chats of the person. */
    sessionId: uuid('session_id').references(() => chatSessions.id, { onDelete: 'cascade' }),
    /** The chat it was remembered in. Null when the person wrote it, or when that chat is gone. */
    learnedInId: uuid('learned_in_id').references(() => chatSessions.id, { onDelete: 'set null' }),
    source: text('source').$type<PersonalMemory['source']>().notNull(),
    text: text('text').notNull(),
    pinned: boolean('pinned').notNull().default(false),
    createdAt,
    updatedAt,
  },
  (t) => [
    index('personal_memories_user_id_updated_at_idx').on(t.userId, t.updatedAt),
    index('personal_memories_session_id_idx').on(t.sessionId),
    index('personal_memories_learned_in_id_idx').on(t.learnedInId),
  ],
)

/** Something new an assistant prepared in a chat. The person reviews it and submits it, or throws it away. */
export const chatDrafts = pgTable(
  'chat_drafts',
  {
    id,
    sessionId: uuid('session_id')
      .notNull()
      .references(() => chatSessions.id, { onDelete: 'cascade' }),
    /** Null for a new project. */
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    /** Text, not an enum, so that a new kind needs no migration. */
    kind: text('kind').$type<DraftKind>().notNull(),
    data: jsonb('data').$type<Record<string, unknown>>().notNull(),
    version: integer('version').notNull().default(1),
    status: text('status').$type<DraftStatus>().notNull().default('open'),
    result: jsonb('result').$type<DraftResult>(),
    createdAt,
    updatedAt,
  },
  (t) => [
    index('chat_drafts_session_id_idx').on(t.sessionId),
    // An assistant always works on the one draft of its kind.
    uniqueIndex('chat_drafts_session_id_kind_open_unique')
      .on(t.sessionId, t.kind)
      .where(sql`${t.status} in ('open', 'submitting')`),
  ],
)

// GitHub repositories, mirrored in the database.

/**
 * How an organization reaches the repositories of one GitHub owner (docs/research/github-auth-and-token-strategy.md).
 *
 * - `app_installation`: an installation of the platform's GitHub App. Its tokens last an hour and are minted when
 *   needed (#40), so the row holds no secret.
 * - `pat`: a fine-grained personal access token, for development and for owners who will not install the app.
 *   `credential_enc` holds only ciphertext, in a versioned envelope (AES-256-GCM with REPO_CREDENTIAL_KEY, #40). `v2:`
 *   binds it to its row (#136); `v1:`, written before, is read and written again as `v2:`. There is no column for the
 *   plain token.
 */
export const gitConnections = pgTable(
  'git_connections',
  {
    id,
    orgId: uuid('org_id')
      .notNull()
      .references(() => organizations.id, { onDelete: 'cascade' }),
    provider: gitProvider('provider').notNull().default('github'),
    kind: gitConnectionKind('kind').notNull(),
    /** The GitHub user or organization whose repositories the connection reaches. */
    owner: text('owner').notNull(),
    name: text('name').notNull(),
    accountType: githubAccountType('account_type'),
    installationId: bigint('installation_id', { mode: 'number' }),
    repositorySelection: githubRepositorySelection('repository_selection'),
    credentialEnc: text('credential_enc'),
    credentialHint: text('credential_hint'),
    /** The GitHub account that installed the app or owns the token. */
    account: text('account'),
    /** When a token stops working. Null for an installation, or a token that does not expire. */
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    verifiedAt: timestamp('verified_at', { withTimezone: true }).notNull().defaultNow(),
    lastUsedAt: timestamp('last_used_at', { withTimezone: true }),
    /** Set when GitHub stopped accepting it: the app was uninstalled or the token was deleted. */
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    createdById: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
    updatedAt,
  },
  (t) => [
    index('git_connections_org_id_provider_owner_idx').on(t.orgId, t.provider, sql`lower(${t.owner})`),
    uniqueIndex('git_connections_org_id_installation_id_unique')
      .on(t.orgId, t.installationId)
      .where(sql`${t.installationId} is not null`),
    check(
      'git_connections_installation_fields',
      sql`${t.kind} <> 'app_installation' or (${t.installationId} is not null and ${t.accountType} is not null
        and ${t.repositorySelection} is not null and ${t.credentialEnc} is null and ${t.credentialHint} is null
        and ${t.expiresAt} is null)`,
    ),
    check(
      'git_connections_pat_fields',
      sql`${t.kind} <> 'pat' or (${t.credentialEnc} is not null and ${t.credentialHint} is not null
        and ${t.installationId} is null and ${t.repositorySelection} is null)`,
    ),
    check('git_connections_installation_id_positive', sql`${t.installationId} > 0`),
    check(
      'git_connections_credential_encrypted',
      sql`${t.credentialEnc} like 'v1:%' or ${t.credentialEnc} like 'v2:%'`,
    ),
    check('git_connections_credential_hint_short', sql`char_length(${t.credentialHint}) between 1 and 4`),
  ],
)

/**
 * The GitHub App refresh token of a user, so that commits and branches are made as them (#41). Their access token
 * lasts 8 hours and stays in memory. Each refresh replaces both tokens, so write the new one in the same transaction.
 * `refresh_token_enc` holds only ciphertext, in the same envelope as `git_connections`, bound to `user_id`.
 */
export const githubUserTokens = pgTable(
  'github_user_tokens',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The id GitHub gives the account, as in `oauth_identities.provider_account_id`. */
    githubAccountId: text('github_account_id').notNull(),
    kind: githubAccessKind('kind').notNull().default('app'),
    /** The name of the account, which can change there. Null for rows from before it was kept. */
    login: text('login'),
    /** For the app. */
    refreshTokenEnc: text('refresh_token_enc'),
    /** GitHub refresh tokens last 6 months. After this the user has to authorize the app again. */
    refreshExpiresAt: timestamp('refresh_expires_at', { withTimezone: true }),
    /** For a personal access token. */
    tokenEnc: text('token_enc'),
    /** Its last characters, to tell it apart. */
    tokenHint: text('token_hint'),
    /** Null when it has no end. */
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    createdAt,
    updatedAt,
  },
  (t) => [
    check(
      'github_user_tokens_refresh_token_encrypted',
      sql`${t.refreshTokenEnc} like 'v1:%' or ${t.refreshTokenEnc} like 'v2:%'`,
    ),
    check('github_user_tokens_token_encrypted', sql`${t.tokenEnc} like 'v2:%'`),
    check(
      'github_user_tokens_kind_fields',
      sql`case ${t.kind}
        when 'app' then ${t.refreshTokenEnc} is not null and ${t.refreshExpiresAt} is not null and ${t.tokenEnc} is null
        else ${t.tokenEnc} is not null and ${t.tokenHint} is not null and ${t.login} is not null and ${t.refreshTokenEnc} is null
      end`,
    ),
  ],
)

/** The repository of a project. A project has at most one. */
export const projectRepositories = pgTable('project_repositories', {
  id,
  projectId: uuid('project_id')
    .notNull()
    .unique()
    .references(() => projects.id, { onDelete: 'cascade' }),
  provider: gitProvider('provider').notNull().default('github'),
  owner: text('owner').notNull(),
  name: text('name').notNull(),
  defaultBranch: text('default_branch'),
  defaultBranchPinned: boolean('default_branch_pinned').notNull().default(false),
  connectionId: uuid('connection_id').references(() => gitConnections.id, { onDelete: 'set null' }),
  status: repoStatus('status').notNull().default('queued'),
  lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
  lastError: text('last_error'),
  createdById: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
  createdAt,
  updatedAt,
})

const repositoryId = uuid('repository_id')
  .notNull()
  .references(() => projectRepositories.id, { onDelete: 'cascade' })

/** Every branch on GitHub. Only the branches someone opened have files (`indexed_sha`). */
export const repoBranches = pgTable(
  'repo_branches',
  {
    id,
    repositoryId,
    name: text('name').notNull(),
    remoteSha: text('remote_sha').notNull(),
    indexedSha: text('indexed_sha'),
    indexedAt: timestamp('indexed_at', { withTimezone: true }),
    isDefault: boolean('is_default').notNull().default(false),
    commitMessage: text('commit_message'),
    commitAuthor: text('commit_author'),
    committedAt: timestamp('committed_at', { withTimezone: true }),
    fileCount: integer('file_count').notNull().default(0),
    ignoredCount: integer('ignored_count').notNull().default(0),
    /** The commit that the code index of this branch is about. Null while it has none. */
    codeIndexedSha: text('code_indexed_sha'),
    codeIndexedAt: timestamp('code_indexed_at', { withTimezone: true }),
  },
  (t) => [unique('repo_branches_repository_id_name_unique').on(t.repositoryId, t.name)],
)

/** The text of stored files, by git blob SHA, shared by every branch that has the file. */
export const repoBlobs = pgTable(
  'repo_blobs',
  {
    repositoryId,
    sha: text('sha').notNull(),
    size: integer('size').notNull(),
    content: text('content').notNull(),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.repositoryId, t.sha] })],
)

/**
 * The tree of an indexed branch: a row for every file and every folder, so a folder lists with `dir = $1`. Only
 * `stored` files have a blob; binary files and the other statuses are listed with their size but not stored.
 */
export const repoFiles = pgTable(
  'repo_files',
  {
    branchId: uuid('branch_id')
      .notNull()
      .references(() => repoBranches.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    /** The folder it is in. Empty for the root. */
    dir: text('dir').notNull(),
    name: text('name').notNull(),
    type: repoEntryType('type').notNull(),
    mode: text('mode').notNull(),
    blobSha: text('blob_sha'),
    size: integer('size').notNull().default(0),
    status: repoFileStatus('status'),
  },
  (t) => [
    primaryKey({ columns: [t.branchId, t.path] }),
    index('repo_files_branch_id_dir_idx').on(t.branchId, t.dir),
    // From a piece of code to the files that hold it.
    index('repo_files_branch_id_blob_sha_idx').on(t.branchId, t.blobSha),
    check('repo_files_only_files_have_blob', sql`(${t.type} = 'dir') = (${t.blobSha} is null)`),
    check('repo_files_only_files_have_status', sql`(${t.type} = 'dir') = (${t.status} is null)`),
  ],
)

/** One person's edit of one file on one branch. A commit is refused while `conflict_blob_sha` is set. */
export const repoFileDrafts = pgTable(
  'repo_file_drafts',
  {
    id,
    repositoryId,
    branch: text('branch').notNull(),
    path: text('path').notNull(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** The blob the edit started from. */
    baseBlobSha: text('base_blob_sha').notNull(),
    content: text('content').notNull(),
    /** The blob the file on the branch moved on to since the edit started. Null while there is no conflict. */
    conflictBlobSha: text('conflict_blob_sha'),
    createdAt,
    updatedAt,
  },
  (t) => [
    unique('repo_file_drafts_repository_id_branch_path_user_id_unique').on(t.repositoryId, t.branch, t.path, t.userId),
    index('repo_file_drafts_user_id_idx').on(t.userId),
    check('repo_file_drafts_conflict_differs', sql`${t.conflictBlobSha} <> ${t.baseBlobSha}`),
  ],
)

/** The syncs of a repository: the queue of the sync jobs, and their history. */
export const repoSyncs = pgTable(
  'repo_syncs',
  {
    id,
    repositoryId,
    trigger: repoSyncTrigger('trigger').notNull(),
    /** The one branch the sync is for. Null for a full sync. */
    branch: text('branch'),
    status: repoSyncStatus('status').notNull().default('queued'),
    requestedById: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    stats: jsonb('stats').$type<RepoSyncStats>(),
    error: text('error'),
    createdAt,
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('repo_syncs_repository_id_created_at_idx').on(t.repositoryId, t.createdAt),
    index('repo_syncs_open_idx')
      .on(t.status, t.createdAt)
      .where(sql`${t.status} in ('queued', 'running')`),
  ],
)

// The code index, and the context packages made from it.

/** A file that was read as code. What it holds is the same on every branch that has the blob, so it is read once. */
export const codeBlobs = pgTable(
  'code_blobs',
  {
    repositoryId,
    sha: text('sha').notNull(),
    /** Null when the language is not one we read: only its pieces are known then. */
    language: text('language').$type<CodeLanguage>(),
    problem: text('problem').$type<CodeProblem['problem']>(),
    facts: jsonb('facts').$type<CodeFacts>().notNull(),
    /** The version of the reader. A newer one reads the file again. */
    reader: integer('reader').notNull(),
    createdAt,
  },
  (t) => [
    primaryKey({ columns: [t.repositoryId, t.sha] }),
    foreignKey({ columns: [t.repositoryId, t.sha], foreignColumns: [repoBlobs.repositoryId, repoBlobs.sha] }).onDelete(
      'cascade',
    ),
  ],
)

export const codeSymbols = pgTable(
  'code_symbols',
  {
    repositoryId,
    sha: text('sha').notNull(),
    /** Its place among the symbols of the file, from 0. */
    position: integer('position').notNull(),
    name: text('name').notNull(),
    container: text('container'),
    kind: codeSymbolKind('kind').notNull(),
    signature: text('signature').notNull(),
    startLine: integer('start_line').notNull(),
    endLine: integer('end_line').notNull(),
    exported: boolean('exported').notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.repositoryId, t.sha, t.position] }),
    foreignKey({ columns: [t.repositoryId, t.sha], foreignColumns: [codeBlobs.repositoryId, codeBlobs.sha] }).onDelete(
      'cascade',
    ),
    // Also for the beginning of a name, whatever the collation of the database.
    index('code_symbols_repository_id_name_idx').on(t.repositoryId, sql`lower(${t.name}) text_pattern_ops`),
    check('code_symbols_lines', sql`${t.startLine} >= 1 and ${t.endLine} >= ${t.startLine}`),
  ],
)

/** A piece of a file, about as long as one function. Its text is in the lines of the blob. */
export const codeChunks = pgTable(
  'code_chunks',
  {
    repositoryId,
    sha: text('sha').notNull(),
    position: integer('position').notNull(),
    startLine: integer('start_line').notNull(),
    endLine: integer('end_line').notNull(),
    /** The words of the piece. Names are also there in their parts: retryPayment, retry, payment. */
    search: tsvector('search').notNull(),
    /** Half the size of a `vector`, and as good for finding. Null while the project does not send code to the provider. */
    embedding: halfvec('embedding', { dimensions: EMBEDDING_DIMENSIONS }),
    embeddingModel: text('embedding_model'),
  },
  (t) => [
    primaryKey({ columns: [t.repositoryId, t.sha, t.position] }),
    foreignKey({ columns: [t.repositoryId, t.sha], foreignColumns: [codeBlobs.repositoryId, codeBlobs.sha] }).onDelete(
      'cascade',
    ),
    index('code_chunks_search_idx').using('gin', t.search),
    index('code_chunks_embedding_idx').using('hnsw', t.embedding.op('halfvec_cosine_ops')),
    check('code_chunks_lines', sql`${t.startLine} >= 1 and ${t.endLine} >= ${t.startLine}`),
    check('code_chunks_embedding_complete', sql`(${t.embedding} is null) = (${t.embeddingModel} is null)`),
  ],
)

/** Relations between places on one branch. A symbol is named with its class, and empty when the whole file is meant. */
export const codeEdges = pgTable(
  'code_edges',
  {
    branchId: uuid('branch_id')
      .notNull()
      .references(() => repoBranches.id, { onDelete: 'cascade' }),
    kind: codeEdgeKind('kind').notNull(),
    fromPath: text('from_path').notNull(),
    fromSymbol: text('from_symbol').notNull().default(''),
    toPath: text('to_path').notNull(),
    toSymbol: text('to_symbol').notNull().default(''),
    certainty: codeCertainty('certainty').notNull(),
    /** For files that changed together: in how many commits. Otherwise how often the relation is in the code. */
    times: integer('times').notNull().default(1),
  },
  (t) => [
    primaryKey({
      name: 'code_edges_pk',
      columns: [t.branchId, t.fromPath, t.fromSymbol, t.kind, t.toPath, t.toSymbol],
    }),
    index('code_edges_branch_id_to_path_to_symbol_idx').on(t.branchId, t.toPath, t.toSymbol),
  ],
)

/** The queue of the index jobs, and their history. */
export const codeIndexJobs = pgTable(
  'code_index_jobs',
  {
    id,
    repositoryId,
    branch: text('branch').notNull(),
    trigger: codeIndexTrigger('trigger').notNull(),
    status: codeIndexStatus('status').notNull().default('queued'),
    commitSha: text('commit_sha'),
    stats: jsonb('stats').$type<CodeIndexStats>(),
    problems: jsonb('problems').$type<CodeProblem[]>().notNull().default([]),
    error: text('error'),
    requestedById: uuid('requested_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
    startedAt: timestamp('started_at', { withTimezone: true }),
    finishedAt: timestamp('finished_at', { withTimezone: true }),
  },
  (t) => [
    index('code_index_jobs_repository_id_created_at_idx').on(t.repositoryId, t.createdAt),
    index('code_index_jobs_open_idx')
      .on(t.status, t.createdAt)
      .where(sql`${t.status} in ('queued', 'running')`),
  ],
)

/** What a step got, or what a person tried out. It holds places and reasons, not the code. */
export const contextPackages = pgTable(
  'context_packages',
  {
    id,
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'cascade' }),
    stepId: text('step_id'),
    storyId: uuid('story_id').references(() => stories.id, { onDelete: 'set null' }),
    /** Who tried it out, or who works on the run. */
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    purpose: contextPurpose('purpose').notNull(),
    task: text('task').notNull(),
    branch: text('branch').notNull(),
    commitSha: text('commit_sha').notNull(),
    search: text('search').$type<ContextSearch>().notNull(),
    budget: integer('budget').notNull(),
    tokens: integer('tokens').notNull(),
    pieces: jsonb('pieces').$type<ContextPiece[]>().notNull(),
    leftOut: jsonb('left_out').$type<ContextPackage['leftOut']>().notNull(),
    createdAt,
  },
  (t) => [
    index('context_packages_project_id_created_at_idx').on(t.projectId, t.createdAt),
    index('context_packages_story_id_idx').on(t.storyId),
    // A step has one package for its plan and one for its work.
    uniqueIndex('context_packages_run_id_step_id_purpose_unique').on(t.runId, t.stepId, t.purpose),
    check('context_packages_run_and_step', sql`(${t.runId} is null) = (${t.stepId} is null)`),
    check('context_packages_within_budget', sql`${t.tokens} <= ${t.budget}`),
  ],
)

/** The pieces that people pinned or removed for a story. */
export const contextChoices = pgTable(
  'context_choices',
  {
    storyId: uuid('story_id')
      .notNull()
      .references(() => stories.id, { onDelete: 'cascade' }),
    path: text('path').notNull(),
    /** With its class. Empty for the whole file. */
    symbol: text('symbol').notNull().default(''),
    choice: contextChoice('choice').notNull(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt,
  },
  (t) => [primaryKey({ columns: [t.storyId, t.path, t.symbol] })],
)

// Environments (docs/adr/0014-environments-of-a-project.md). None of these tables has a value of a variable or a full path.

/** The computers that people use ADLC on. Each one is known only to its person. */
export const computers = pgTable(
  'computers',
  {
    id,
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    /** Made up on the computer, so it says nothing about it. */
    key: uuid('key').notNull(),
    name: text('name').notNull(),
    platform: computerPlatform('platform').notNull(),
    createdAt,
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique('computers_user_id_key_unique').on(t.userId, t.key)],
)

const computerId = uuid('computer_id')
  .notNull()
  .references(() => computers.id, { onDelete: 'cascade' })

/** What a check of an environment found. */
export const environmentChecks = pgTable(
  'environment_checks',
  {
    id,
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    computerId,
    /** The run that waited for it. */
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'cascade' }),
    folderName: text('folder_name').notNull(),
    passed: boolean('passed').notNull(),
    items: jsonb('items').$type<CheckItem[]>().notNull(),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('environment_checks_project_id_computer_id_checked_at_idx').on(t.projectId, t.computerId, t.checkedAt),
    index('environment_checks_computer_id_idx').on(t.computerId),
    index('environment_checks_run_id_checked_at_idx').on(t.runId, t.checkedAt),
  ],
)

/** The values of variables that a project stores for its developers (ADR 0018). */
export const storedVariables = pgTable(
  'stored_variables',
  {
    id,
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** A secret one is never shown again. A plain one is encrypted as well. */
    isSecret: boolean('is_secret').notNull(),
    valueEnc: text('value_enc').notNull(),
    /** Who got the value before this does not have the one of now. */
    valueChangedAt: timestamp('value_changed_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt,
    updatedAt,
  },
  (t) => [
    uniqueIndex('stored_variables_project_id_name_unique').on(t.projectId, t.name),
    check('stored_variables_value_encrypted', sql`${t.valueEnc} like 'v2:%'`),
  ],
)

/** The services that ADLC started in a folder of a computer. */
export const runEnvironments = pgTable(
  'run_environments',
  {
    /** Made on the computer, so that a report that is sent twice is one environment. */
    id: uuid('id').primaryKey(),
    projectId: uuid('project_id')
      .notNull()
      .references(() => projects.id, { onDelete: 'cascade' }),
    computerId,
    runId: uuid('run_id').references(() => runs.id, { onDelete: 'set null' }),
    folderName: text('folder_name').notNull(),
    isOwn: boolean('is_own').notNull().default(false),
    status: environmentStatus('status').notNull(),
    services: jsonb('services').$type<RunningService[]>().notNull(),
    sharesDatabase: boolean('shares_database').notNull().default(false),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    stoppedAt: timestamp('stopped_at', { withTimezone: true }),
    updatedAt,
  },
  (t) => [
    index('run_environments_project_id_computer_id_started_at_idx').on(t.projectId, t.computerId, t.startedAt),
    index('run_environments_computer_id_idx').on(t.computerId),
    index('run_environments_run_id_idx').on(t.runId),
    check('run_environments_stopped', sql`(${t.status} = 'stopped') = (${t.stoppedAt} is not null)`),
  ],
)
