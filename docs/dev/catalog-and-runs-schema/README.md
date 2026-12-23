# Catalog and runs schema

## Overview

This adds the database tables and shared contracts for agents, skills, workflows and runs. The API, the web app, the
extension and the orchestrator can now build on one model. A new database also starts with a working set of agents and
workflows.

- Sub-issue: [#7 Agents, skills, workflows and runs schema](https://github.com/Rajnish-J/ADLC/issues/7)
- Parent spec: [#65 Data model and shared contracts](https://github.com/Rajnish-J/ADLC/issues/65). This work covers
  **only #7**. #6 is done, see [Identity schema and contracts](../identity-schema-and-contracts/README.md). Stories (#51),
  and memory and repositories (#8), are still to do.
- Branch: `feat/catalog-and-runs-schema`, [PR #81](https://github.com/Rajnish-J/ADLC/pull/81)

No endpoint, screen or engine uses these tables yet. #23, #24 and #27 to #32 add them.

## What was built

### #7 Agents, skills, workflows and runs schema (`a99c816`)

**Catalog tables**

| Table | Holds |
|---|---|
| `agents`, `skills` | Who can do the work, and instructions an agent can load. Each comes from the platform (`builtin`), one project (`platform`) or a project's repository (`repository`) |
| `project_agents` | Which agents a project has turned on |
| `workflows` | The steps of a workflow, as JSON. Without a project it is a template |

**Run tables**

| Table | Holds |
|---|---|
| `runs` | One execution of a workflow, with a snapshot of the workflow as it was at the start |
| `run_steps` | Each step, its output, its approval and its gate verdict |
| `step_assignments` | An agent step handed to a harness, once for the plan and once for the execution |
| `run_events` | The event log, numbered per run |
| `run_evaluations` | The score and verdict of each evaluator |
| `run_changes` | The files, commits and patch a run produced |
| `run_feedback` | Thumbs up or down, one per person |

A **harness** is the coding agent that does a step in VS Code, such as Claude Code or Copilot.

**Contracts** in `v2/packages/contracts/src/`: `workflowSpec.ts`, `catalog.ts`, `runs.ts` and `runEvents.ts`. The database
enums are built from the lists in these files.

**Default catalog** in `v2/apps/api/src/db/catalog.ts`, with the agents' instructions in `v2/apps/api/catalog/agents/`:

| Workflow | Steps |
|---|---|
| Story delivery (default) | Plan, approve plan, implement, test, quality gate, review, PR description, approve merge |
| Quick fix | Implement, after a person approves the agent's plan, then review |

The agents are Planner, Implementer, Tester, Reviewer and PR Author.

**Parity table:** [`v2/services/orchestrator/SCHEMA.md`](../../../v2/services/orchestrator/SCHEMA.md) says which tables the
Python orchestrator will mirror, who writes each one, and which issue adds the mirror.

## Files changed

| Area | Files |
|---|---|
| Contracts | `workflowSpec.ts`, `catalog.ts`, `runs.ts`, `runEvents.ts`, `index.ts` |
| Database | `schema.ts`, `migrations/0002_catalog_and_runs.sql` |
| Seed | `catalog.ts`, `seed.ts`, `cli.ts` (its message), `catalog/agents/*.md` |
| Orchestrator | `SCHEMA.md` |
| Tests | See the test report below |

No package was added. No existing table, column or contract changed.

## Architecture and decisions

```mermaid
erDiagram
  projects ||--o{ agents : defines
  projects ||--o{ skills : defines
  projects ||--o{ project_agents : "turns on"
  agents ||--o{ project_agents : ""
  projects ||--o{ workflows : has
  projects ||--o{ runs : has
  workflows |o--o{ runs : "starts"
  users |o--o{ runs : "starts"
  runs ||--o{ run_steps : ""
  runs ||--o{ step_assignments : ""
  runs ||--o{ run_events : ""
  runs ||--o{ run_evaluations : ""
  runs ||--o| run_changes : ""
  runs ||--o{ run_feedback : ""
```

Deleting a run or its project deletes all its details. Deleting a workflow or a user keeps the run and clears the link.

| Decision | Choice | Why |
|---|---|---|
| Link from runs to stories (author) | Left to #51 | The `stories` table does not exist yet, and a real foreign key needs it |
| Workflow spec types (author) | Zod schemas in `packages/contracts` | #65 makes contracts the only source of shared types. #28 has a comment, because it names `packages/core` |
| Default catalog (author) | 2 workflows, 5 agents, no skills. Text written fresh | The project plan rules out reusing v1 code |
| Skills | Their own table; v1 kept them with agents | #7 asks for it |
| Azure and Foundry fields | Removed | v2 has no Foundry; other providers are not decided yet |
| Settings of a workflow node | Checked per kind; unknown fields are refused | A misspelled setting fails at once instead of being ignored |
| Rules about the whole graph | Not checked here | An unfinished workflow can be saved. #28 validates it before a run |
| Event types | Text in the database, checked by the contract | A new event type needs no migration |
| Built-in agents and templates | Updated from the code on every seed | Nobody can edit them in the platform |

## How to run and use it

To update an existing local database, run this in `v2/`:

```bash
npm install
npm run db:migrate
npm run db:seed
```

The seed also adds the catalog to a database that was seeded before. It keeps what a project chose: an agent that was turned
off stays off, and a project that has workflows gets no new ones.

Check a workflow and get its type:

```ts
import { WorkflowSpecSchema, type WorkflowSpec } from '@adlc/contracts'

const spec: WorkflowSpec = WorkflowSpecSchema.parse(input)
```

Parsing fills in the settings an agent step leaves out, such as `requirePlanApproval: true`.

- **Change a built-in agent:** edit its file in `v2/apps/api/catalog/agents/` or its entry in `catalog.ts`, then run the seed.
- **Add a table:** follow [Changing the schema](../foundation-developer-platform/README.md#changing-the-schema), and add the
  table to `SCHEMA.md`. A test fails if you forget.

## Traceability

| # | Source | Criterion | Implementation | Proof | Status |
|---|---|---|---|---|---|
| 1 | #7 | The 11 tables exist | `schema.ts`, migration `0002_catalog_and_runs.sql` | `migrate.db.test.ts`: exact table list | Done |
| 2 | #7 | Workflows store a JSON spec, runs a snapshot of it; runs store driver, origin, status and timestamps | `workflows.spec`, `runs.spec_snapshot` and the other `runs` columns | `runs.db.test.ts`: the snapshot survives edits and deletion; `contracts.db.test.ts` | Done |
| 3 | #7 | `step_assignments` supports pending, delivered, submitted and cancelled | `step_assignment_status` | `runs.db.test.ts`: every status is stored | Done |
| 4 | #7 | The `orchestrator` schema is reserved for LangGraph checkpoints | `orchestratorSchema` in `schema.ts` | `migrate.db.test.ts`: it exists and is empty | Done |
| 5 | #7 | Contracts export workflow spec, run and event types | `workflowSpec.ts`, `catalog.ts`, `runs.ts`, `runEvents.ts` | `workflowSpec.test.ts`, `runs.test.ts`, `contracts.db.test.ts` | Done |
| 6 | #7 | A documented parity table maps each table to its Python mirror | `services/orchestrator/SCHEMA.md` | `schema.test.ts`: lists every table and no others | Done |
| 7 | #7 | `db:seed` creates the catalog defaults | `catalog.ts`, `seed.ts`, `catalog/agents/` | `seed.db.test.ts`, `catalog.test.ts`; upgrade of a database seeded by the earlier code | Done |

The acceptance criteria of #65 itself stay open until #51 and #8 are done.

## Test report

Run on 2026-12-22 at `a99c816` in a clean clone with Node 24.22.2, using the commands from `ci.yml`. Several commands ran at
the same time, so each time is higher than it would be alone.

| Command | Result | Time |
|---|---|---|
| `npm ci` | Pass | 10 s |
| `npm run lint` | Pass | 9 s |
| `npm run typecheck` | Pass | 21 s |
| `npm test` | 135 of 135 pass, 14 files | 7 s |
| `npm run build` | Pass | 8 s |
| `npm run db:migrate` and `db:seed`, twice each | Pass; the same row counts as after one run | 18 s |
| `npm run test:db` | 40 of 40 pass, 5 files | 11 s |
| `npm run db:generate -w @adlc/api` | Pass; nothing left to generate | 2 s |
| `uv sync --locked`, `ruff check`, `ruff format --check` | Pass | under 1 s |
| `uv run mypy` | Pass | 13 s |
| `uv run pytest` | 12 of 12 pass | 5 s |

Checked by hand on the branch: a database that was migrated and seeded by the code before this work, with one member removed,
gained the catalog after `db:migrate` and `db:seed`. The member stayed removed.

| Test file in `v2/` | What it proves |
|---|---|
| `packages/contracts/src/workflowSpec.test.ts` (new) | Which nodes, specs, slugs and harness names are valid |
| `packages/contracts/src/runs.test.ts` (new) | The lists of statuses and types; which events and changes are valid |
| `apps/api/src/db/catalog.test.ts` (new) | Each default agent is complete; each default workflow is connected and uses agents that exist |
| `apps/api/src/db/schema.test.ts` (new) | `SCHEMA.md` lists every table and no others |
| `apps/api/src/db/catalog.db.test.ts` (new) | Unique slugs, valid sources, one default workflow per project |
| `apps/api/src/db/runs.db.test.ts` (new) | Snapshots, deletion rules, assignment statuses, no duplicates |
| `apps/api/src/db/contracts.db.test.ts` (extended) | Rows of every new table match the contracts |
| `apps/api/src/db/seed.db.test.ts` (extended) | The defaults, safe re-runs, kept choices, older databases |
| `apps/api/src/db/migrate.db.test.ts` (extended) | The new tables, enums, indexes and the empty `orchestrator` schema |

To rerun them: `npm test`, and `npm run test:db` with the database running.

## Known limitations and follow-ups

- **Runs have no story or task yet.** #51 adds both columns and extends the `Run` contract.
- **Two v1 columns on `runs` are left out:** the extension's own run id, which stopped duplicate reports, and the time the end
  of a run was passed on. #24 and #29 add them if they need them.
- **A platform agent or skill belongs to one project.** Sharing one across an organization needs a schema change (#23, #31).
- **Tool names are placeholders.** `read_files`, `edit_files` and the others mean nothing until #30 maps them to real tools.
- **No request schemas yet.** Inputs for the catalog and runs belong to #23, #24 and #30, live events to #19 and #24.
- **The Python mirrors do not exist yet.** #27 adds the first ones, and the test that compares them with the database.
