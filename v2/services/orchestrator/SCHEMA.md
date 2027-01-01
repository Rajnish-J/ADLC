# Database tables and their Python mirrors

The API owns the database: [`apps/api/src/db/schema.ts`](../../apps/api/src/db/schema.ts) defines every table and every
migration. The orchestrator reads and writes some of the same tables through SQLAlchemy Core. This page says which ones,
so that both sides stay in step.

The mirrors live in `app/db/tables.py`, under the name given here. The issue in the last column adds a mirror that does not
exist yet. "None" means the orchestrator does not use the table. `tests/test_schema_parity.py` compares every mirror with
the latest Drizzle snapshot in `apps/api/migrations/meta`: table and column names, types, nullability, primary keys and
enum values. It needs no database, because CI already fails when `schema.ts` and the snapshot disagree.

| Table | Python mirror | Written by | Mirror added by |
|---|---|---|---|
| `organizations` | None | API | |
| `organization_email_domains` | None | API | |
| `users` | `users` | API | #27 |
| `invitations` | None | API | |
| `oauth_identities` | None | API | |
| `sessions` | None | API | |
| `personal_access_tokens` | None | API | |
| `computer_sign_in_codes` | None | API | |
| `notifications` | None | API | |
| `projects` | `projects` | API | #27 |
| `project_members` | `project_members` | API | #27 |
| `agents` | `agents` | Orchestrator | #29 |
| `skills` | `skills` | Orchestrator | #31 |
| `project_agents` | `project_agents` | Orchestrator | #29 |
| `workflows` | `workflows` | Orchestrator | #29 |
| `runs` | `runs` | Orchestrator | #29 |
| `run_steps` | `run_steps` | Orchestrator | #29 |
| `step_assignments` | `step_assignments` | Orchestrator | #30 |
| `harness_windows` | `harness_windows` | Orchestrator | #30 |
| `run_events` | `run_events` | API and orchestrator | #29 |
| `run_artifacts` | `run_artifacts` | Orchestrator | #150 |
| `test_runs` | `test_runs` | Orchestrator | #155 |
| `test_results` | `test_results` | Orchestrator | #155 |
| `debug_sessions` | `debug_sessions` | Orchestrator | #155 |
| `diagnoses` | `diagnoses` | Orchestrator | #155 |
| `run_evaluations` | `run_evaluations` | Orchestrator | #32 |
| `run_changes` | `run_changes` | Orchestrator | #172 |
| `run_feedback` | None | API | |
| `policies` | `policies` | API | #180 |
| `guidelines` | `guidelines` | API | #180 |
| `policy_results` | `policy_results` | Orchestrator | #180 |
| `policy_exceptions` | `policy_exceptions` | API | #180 |
| `benchmark_tasks` | None | API | |
| `benchmarks` | None | API | |
| `benchmark_setups` | None | API | |
| `benchmark_tries` | None | API | |
| `stories` | `stories` | API | #29 |
| `story_tasks` | `story_tasks` | API | #29 |
| `project_boards` | None | API | |
| `story_external_links` | None | API | |
| `story_activity` | `story_activity` | API and orchestrator | #29 |
| `audit_log` | None | API | |
| `memory_items` | None | API | |
| `chat_sessions` | None | API | |
| `chat_messages` | None | API | |
| `chat_ratings` | None | API | |
| `personal_memories` | None | API | |
| `chat_drafts` | None | API | |
| `git_connections` | None | API | |
| `ai_providers` | None | API | |
| `mcp_servers` | None | API | |
| `disabled_tools` | None | API | |
| `web_access` | None | API | |
| `stored_variables` | None | API | |
| `github_user_tokens` | None | API | |
| `project_repositories` | None | API | |
| `repo_branches` | None | API | |
| `repo_blobs` | None | API | |
| `repo_files` | None | API | |
| `repo_file_drafts` | None | API | |
| `repo_syncs` | None | API | |
| `code_blobs` | None | API | |
| `code_symbols` | None | API | |
| `code_chunks` | None | API | |
| `code_edges` | None | API | |
| `code_index_jobs` | None | API | |
| `context_packages` | None | API | |
| `context_choices` | None | API | |
| `computers` | None | API | |
| `environment_checks` | `environment_checks` | API | #193 |
| `run_environments` | None | API | |

`db:seed` in the API also writes the built-in agents and the workflow templates.

A trigger refuses every update, delete and truncate on `audit_log`, so an entry can only be added. The API writes them
all, those of catalog changes included.

## Types

| Drizzle | SQLAlchemy |
|---|---|
| `uuid` | `postgresql.UUID(as_uuid=False)` |
| `text` | `Text` |
| `text().array()` | `postgresql.ARRAY(Text)` |
| `integer`, `smallint`, `bigint` | `Integer`, `SmallInteger`, `BigInteger` |
| `doublePrecision` | `Double` |
| `boolean` | `Boolean` |
| `timestamp(withTimezone)` | `DateTime(timezone=True)` |
| `date` | `Date` |
| `jsonb` | `postgresql.JSONB` |
| `pgEnum` | `postgresql.ENUM(..., create_type=False)` |
| `vector(n)` (pgvector) | `pgvector.sqlalchemy.Vector(n)` |
| `tsvector` | `postgresql.TSVECTOR` |

## Embedding dimension

`memory_items.embedding` is a `vector(1536)`. The size is `EMBEDDING_DIMENSIONS` in
[`packages/contracts/src/memory.ts`](../../packages/contracts/src/memory.ts), and the model in `AI_EMBEDDING_MODEL` must
return vectors of exactly that length. To change it, change the constant, generate and commit a migration, and embed
every memory item again. `code_chunks.embedding` is a `halfvec` of the same size, and is filled again by a rebuild of the
code index. A Python mirror must use the same size.

## The `orchestrator` schema

Migrations create the schema `orchestrator` and leave it empty. It is reserved for the checkpoint tables of LangGraph,
which LangGraph creates and changes itself when the
orchestrator starts (`app/runs/checkpoints.py`). Never add a table to it in `schema.ts`.

## When you change `schema.ts`

Add new tables to the first table on this page. A test in `apps/api/src/db/schema.test.ts` fails when one is missing. If a
table has a mirror, change the mirror in the same pull request.
