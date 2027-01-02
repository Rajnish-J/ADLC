import { EMBEDDING_DIMENSIONS } from '@adlc/contracts'
import { eq, sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { withDb } from './client.js'
import { runMigrations } from './migrate.js'
import { oauthIdentities, organizations, users } from './schema.js'
import { createTestDatabase } from './testDatabase.js'

let database: Awaited<ReturnType<typeof createTestDatabase>>

async function column(query: ReturnType<typeof sql>): Promise<unknown[]> {
  const { rows } = await withDb(database.url, (db) => db.execute<{ value: unknown }>(query))
  return rows.map((row) => row.value)
}
const applied = () => column(sql`select hash as value from drizzle.__drizzle_migrations order by id`)

beforeAll(async () => {
  database = await createTestDatabase()
  await withDb(database.url, runMigrations)
})
afterAll(() => database?.drop())

describe('migrations', () => {
  it('create the expected tables', async () => {
    expect(
      await column(sql`select table_name as value from information_schema.tables
        where table_schema = 'public' order by table_name`),
    ).toEqual([
      ...[
        'agents',
        'ai_providers',
        'audit_log',
        'benchmark_setups',
        'benchmark_tasks',
        'benchmark_tries',
        'benchmarks',
        'chat_drafts',
        'chat_messages',
        'chat_ratings',
        'chat_sessions',
        'code_blobs',
        'code_chunks',
        'code_edges',
        'code_index_jobs',
        'code_symbols',
        'computer_sign_in_codes',
        'computers',
        'context_choices',
        'context_packages',
        'debug_sessions',
        'diagnoses',
        'disabled_tools',
        'environment_checks',
        'git_connections',
        'github_user_tokens',
        'guidelines',
        'harness_windows',
        'invitations',
        'mcp_servers',
        'memory_items',
        'notifications',
      ],
      ...['oauth_identities', 'organization_email_domains', 'organizations', 'personal_access_tokens'],
      'personal_memories',
      ...['policies', 'policy_exceptions', 'policy_results'],
      ...['project_agents', 'project_boards', 'project_members', 'project_repositories', 'projects'],
      ...['repo_blobs', 'repo_branches', 'repo_file_drafts', 'repo_files', 'repo_syncs'],
      ...[
        'run_artifacts',
        'run_changes',
        'run_environments',
        'run_evaluations',
        'run_events',
        'run_feedback',
        'run_steps',
        'runs',
      ],
      ...[
        'sessions',
        'skills',
        'step_assignments',
        'stored_variables',
        'stories',
        'story_activity',
        'story_external_links',
        'story_tasks',
      ],
      ...['test_results', 'test_runs', 'users', 'web_access', 'workflows'],
    ])
  })

  it('create the expected enums', async () => {
    expect(
      await column(sql`select t.typname || ': ' || string_agg(e.enumlabel, ', ' order by e.enumsortorder) as value
        from pg_type t join pg_enum e on e.enumtypid = t.oid group by t.typname order by t.typname`),
    ).toEqual([
      'access_token_kind: token, computer',
      'ai_provider_kind: anthropic, openai, groq, compatible',
      'catalog_source: builtin, platform, repository',
      'chat_role: user, assistant, tool',
      'code_certainty: certain, likely',
      'code_edge_kind: imports, calls, tests, routes_to, uses_table, changes_with',
      'code_index_status: queued, running, succeeded, failed',
      'code_index_trigger: sync, rebuild, settings',
      'code_symbol_kind: function, class, method, constant, type, component, table',
      'computer_platform: windows, macos, linux, other',
      'context_choice: pin, remove',
      'context_purpose: plan, implement, review',
      'debug_session_status: collecting, diagnosing, diagnosed, resolved, dismissed',
      'debug_trigger: tests_failed, person, agent',
      'environment_status: starting, running, failed, stopped',
      'execution_target: local, server',
      'git_connection_kind: app_installation, pat',
      'git_provider: github',
      'github_access_kind: app, pat',
      'github_account_type: user, organization',
      'github_repository_selection: all, selected',
      'issue_provider: github',
      'mcp_transport: http, stdio',
      'memory_kind: note, decision, convention, learning, summary',
      'memory_scope: story, project',
      'memory_source: manual, run, story_done, promotion, profile, debug',
      'memory_status: proposed, accepted, rejected, archived',
      'notification_kind: token.created, identity.linked, identity.unlinked, github.token_saved, run.waiting',
      'oauth_provider: google, github',
      'org_role: org_admin, member',
      'project_role: owner, lead, developer, viewer',
      'repo_entry_type: file, dir',
      'repo_file_status: stored, binary, too_large, non_utf8, secret, submodule, symlink',
      'repo_status: queued, syncing, ready, failed',
      'repo_sync_status: queued, running, succeeded, failed',
      'repo_sync_trigger: link, manual, branch, commit, startup',
      'run_driver: extension, orchestrator',
      'run_origin: extension, server, web',
      'run_purpose: work, benchmark',
      'run_status: requested, queued, running, awaiting_approval, completed, failed, cancelled, expired',
      'run_step_status: running, succeeded, failed, skipped, blocked',
      'step_assignment_status: pending, delivered, submitted, cancelled',
      'step_phase: plan, execute',
      'story_activity_kind: created, updated, status_changed, assigned, unassigned, blocked, unblocked, ' +
        'task_added, task_updated, task_removed, link_added, link_removed, run_started, run_finished',
      'story_priority: critical, high, medium, low',
      'story_status: draft, ready, in_progress, in_review, done',
      'task_status: todo, in_progress, done',
    ])
  })

  it('reserve an empty orchestrator schema for LangGraph', async () => {
    expect(
      await column(sql`select n.nspname || ': ' || count(c.oid) as value from pg_namespace n
        left join pg_class c on c.relnamespace = n.oid where n.nspname = 'orchestrator' group by n.nspname`),
    ).toEqual(['orchestrator: 0'])
  })

  it('index lookups by email, project key and membership', async () => {
    const indexes = await column(sql`select indexname as value from pg_indexes where schemaname = 'public'`)
    expect(indexes).toEqual(
      expect.arrayContaining([
        'users_email_unique',
        'projects_org_id_key_unique',
        'project_members_project_id_user_id_pk',
        'project_members_user_id_idx',
        'oauth_identities_provider_provider_account_id_pk',
        'oauth_identities_user_id_idx',
        'sessions_user_id_idx',
        'personal_access_tokens_user_id_idx',
      ]),
    )
  })

  it('index the run lists, open assignments and workflows of a project', async () => {
    const indexes = await column(sql`select indexname as value from pg_indexes where schemaname = 'public'`)
    expect(indexes).toEqual(
      expect.arrayContaining([
        'runs_project_id_status_idx',
        'runs_project_id_created_at_idx',
        'runs_user_id_status_idx',
        'step_assignments_run_id_status_idx',
        'workflows_project_id_idx',
      ]),
    )
  })

  it('index boards, assigned stories, story history and the audit log', async () => {
    const indexes = await column(sql`select indexname as value from pg_indexes where schemaname = 'public'`)
    expect(indexes).toEqual(
      expect.arrayContaining([
        'stories_project_id_status_rank_idx',
        'stories_assignee_id_status_idx',
        'story_activity_story_id_created_at_idx',
        'audit_log_org_id_created_at_idx',
        'audit_log_project_id_created_at_idx',
        'audit_log_target_type_target_id_idx',
        'runs_story_id_idx',
        'runs_task_id_idx',
      ]),
    )
  })

  it('install pgvector for the memory embeddings', async () => {
    expect(await column(sql`select extname as value from pg_extension where extname = 'vector'`)).toEqual(['vector'])
    expect(
      await column(sql`select format_type(atttypid, atttypmod) as value from pg_attribute
        where attrelid = 'memory_items'::regclass and attname = 'embedding'`),
    ).toEqual([`vector(${EMBEDDING_DIMENSIONS})`])
  })

  it('index memory search and the repository mirror', async () => {
    const indexes = await column(sql`select indexname || ' ' || indexdef as value from pg_indexes
      where schemaname = 'public' and tablename in ('memory_items', 'git_connections', 'project_repositories',
        'repo_branches', 'repo_blobs', 'repo_files', 'repo_file_drafts', 'repo_syncs')`)
    const names = indexes.map((index) => String(index).split(' ')[0])
    expect(names).toEqual(
      expect.arrayContaining([
        'memory_items_project_id_scope_status_idx',
        'memory_items_story_id_idx',
        'memory_items_run_id_idx',
        'memory_items_search_idx',
        'memory_items_embedding_idx',
        'memory_items_project_id_source_source_ref_unique',
        'git_connections_org_id_provider_owner_idx',
        'git_connections_org_id_installation_id_unique',
        'project_repositories_project_id_unique',
        'repo_branches_repository_id_name_unique',
        'repo_blobs_repository_id_sha_pk',
        'repo_files_branch_id_path_pk',
        'repo_files_branch_id_dir_idx',
        'repo_file_drafts_repository_id_branch_path_user_id_unique',
        'repo_file_drafts_user_id_idx',
        'repo_syncs_repository_id_created_at_idx',
        'repo_syncs_open_idx',
      ]),
    )
    expect(indexes).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/^memory_items_embedding_idx .*USING hnsw \(embedding vector_cosine_ops\)/),
        expect.stringMatching(/^memory_items_search_idx .*USING gin \(search\)/),
      ]),
    )
  })

  it('are safe to run again', async () => {
    const before = await applied()
    expect(before.length).toBeGreaterThan(0)
    await withDb(database.url, runMigrations)
    expect(await applied()).toEqual(before)
  })

  it('refuse an email that is not lowercase', async () => {
    const insert = withDb(database.url, (db) =>
      db.execute(sql`with org as (insert into organizations (name, slug) values ('Test', 'test') returning id)
        insert into users (org_id, email, display_name) select id, 'Mixed@Example.com', 'Mixed' from org`),
    )
    await expect(insert).rejects.toMatchObject({ cause: { constraint: 'users_email_lowercase' } })
  })
})

describe('oauth_identities', () => {
  let userId: string
  const addIdentity = (identity: Omit<typeof oauthIdentities.$inferInsert, 'userId'>) =>
    withDb(database.url, (db) => db.insert(oauthIdentities).values({ ...identity, userId }))

  beforeAll(async () => {
    userId = await withDb(database.url, async (db) => {
      const [org] = await db.insert(organizations).values({ name: 'OAuth', slug: 'oauth' }).returning()
      const [user] = await db
        .insert(users)
        .values({ orgId: org!.id, email: 'ada@example.com', displayName: 'Ada' })
        .returning()
      return user!.id
    })
    await addIdentity({ provider: 'google', providerAccountId: '1', email: 'ada@example.com' })
  })

  it('let one user sign in with Google and GitHub, even with the same account id', async () => {
    await addIdentity({ provider: 'github', providerAccountId: '1', email: 'ada@users.example.com' })
    const rows = await withDb(database.url, (db) =>
      db.select().from(oauthIdentities).where(eq(oauthIdentities.userId, userId)),
    )
    expect(rows.map((row) => row.provider).sort()).toEqual(['github', 'google'])
  })

  it('refuse the same provider account twice', async () => {
    await expect(
      addIdentity({ provider: 'google', providerAccountId: '1', email: 'other@example.com' }),
    ).rejects.toMatchObject({ cause: { constraint: 'oauth_identities_provider_provider_account_id_pk' } })
  })

  it('refuse an email that is not lowercase', async () => {
    await expect(
      addIdentity({ provider: 'google', providerAccountId: '2', email: 'Ada@Example.com' }),
    ).rejects.toMatchObject({ cause: { constraint: 'oauth_identities_email_lowercase' } })
  })

  it('are removed with their user', async () => {
    const left = await withDb(database.url, async (db) => {
      await db.delete(users).where(eq(users.id, userId))
      return db.select().from(oauthIdentities)
    })
    expect(left).toEqual([])
  })
})
