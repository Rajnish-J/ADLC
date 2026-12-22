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
| `users` | `users` | API | #27 |
| `oauth_identities` | None | API | |
| `projects` | `projects` | API | #27 |
| `project_members` | `project_members` | API | #27 |
| `agents` | `agents` | Orchestrator | #31 |
| `skills` | `skills` | Orchestrator | #31 |
| `project_agents` | `project_agents` | Orchestrator | #31 |
| `workflows` | `workflows` | Orchestrator | #31 |
| `runs` | `runs` | Orchestrator | #29 |
| `run_steps` | `run_steps` | Orchestrator | #29 |
| `step_assignments` | `step_assignments` | Orchestrator | #30 |
| `run_events` | `run_events` | API and orchestrator | #29 |
| `run_evaluations` | `run_evaluations` | Orchestrator | #32 |
| `run_changes` | `run_changes` | API | #29 |
| `run_feedback` | None | API | |
| `stories` | `stories` | API | #29 |
| `story_tasks` | `story_tasks` | API | #29 |
| `project_boards` | None | API | |
| `story_external_links` | None | API | |
| `story_activity` | None | API | |
| `audit_log` | `audit_log` | API and orchestrator | #31 |

`db:seed` in the API also writes the built-in agents and the workflow templates.

A trigger refuses every update, delete and truncate on `audit_log`, so both sides can only add entries.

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

## The `orchestrator` schema

Migrations create the schema `orchestrator` and leave it empty. It is reserved for the checkpoint tables of LangGraph,
which LangGraph creates and changes itself (#29). Never add a table to it in `schema.ts`.

## When you change `schema.ts`

Add new tables to the first table on this page. A test in `apps/api/src/db/schema.test.ts` fails when one is missing. If a
table has a mirror, change the mirror in the same pull request.
