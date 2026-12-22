# Stories and boards schema

## Overview

This adds the database tables and shared contracts for stories, tasks, boards, story activity and the audit log. It also
links runs to the story and task they work on, so work can be followed from the plan to the result.

- Sub-issue: [#51 Stories, tasks, boards and activity schema](https://github.com/Rajnish-J/ADLC/issues/51)
- Parent spec: [#65 Data model and shared contracts](https://github.com/Rajnish-J/ADLC/issues/65). This work covers
  **only #51**. #6 and #7 are done, see [Identity schema and contracts](../identity-schema-and-contracts/README.md) and
  [Catalog and runs schema](../catalog-and-runs-schema/README.md). Memory and repositories (#8) are still to do.
- Branch: `feat/stories-and-boards-schema`, [PR #82](https://github.com/Rajnish-J/ADLC/pull/82)

No endpoint or screen uses these tables yet. #21 adds the endpoints, and #16 starts writing the audit log.

## What was built

### #51 Stories, tasks, boards and activity schema (`6c6de56`)

**New tables**

| Table | Holds |
|---|---|
| `stories` | The work a team plans: number, title, description, status, priority, assignee, labels, acceptance criteria, blocked flag with a reason, due date |
| `story_tasks` | The parts of a story. A task can link to one GitHub issue |
| `project_boards` | The columns of a board, in order. One board per project can be the default |
| `story_external_links` | The GitHub issues a story is linked to |
| `story_activity` | The history a team sees on a story |
| `audit_log` | The permanent record of who changed what, in the whole organization |

**New columns on existing tables**

| Column | Purpose |
|---|---|
| `projects.next_story_number` | The number the next story gets, starting at 1 |
| `runs.story_id`, `runs.task_id` | What a run works on. Both can be empty. The `Run` contract has `storyId` and `taskId` |

**Contracts** in `v2/packages/contracts/src/`: `stories.ts`, `tasks.ts`, `boards.ts` and `activity.ts`. They hold the DTOs,
the inputs to create and change stories and tasks, and the rules for moving a story between statuses. The database enums
are built from the lists in these files.

**Seed:** the demo project gets a board with one column per status.

## Files changed

| Area | Files |
|---|---|
| Contracts | `stories.ts`, `tasks.ts`, `boards.ts`, `activity.ts`, `runs.ts`, `index.ts` |
| Database | `schema.ts`, `migrations/0003_stories_and_boards.sql`, `migrations/0004_audit_log_append_only.sql` |
| Seed | `seed.ts` |
| Orchestrator | `SCHEMA.md` |
| Tests | See the test report below |

No package was added. The migrations only add things.

## Architecture and decisions

```mermaid
erDiagram
  projects ||--o{ stories : has
  projects ||--o{ project_boards : has
  stories ||--o{ story_tasks : ""
  stories ||--o{ story_external_links : ""
  stories ||--o{ story_activity : ""
  users |o--o{ stories : "is assigned"
  users |o--o{ story_tasks : "is assigned"
  stories |o--o{ runs : "is worked on by"
  story_tasks |o--o{ runs : "is worked on by"
  audit_log
```

**What a deletion does**

| Deleted | Effect |
|---|---|
| Project | Its stories and boards are deleted too |
| Story | Its tasks, links and activity are deleted too. Its runs stay, without the link |
| Task | Its runs stay on the story, without the link to the task |
| User | Stories, tasks and activity stay, without that person |
| Any of these | The audit log keeps its entries |

**How a story moves.** Every other move is refused.

```mermaid
stateDiagram-v2
  draft --> ready: Mark ready (lead)
  ready --> draft: Back to draft (lead)
  ready --> in_progress: Start
  in_progress --> ready: Stop work
  in_progress --> in_review: Send for review
  in_review --> in_progress: Back to in progress
  in_review --> done: Mark done (lead)
  done --> in_progress: Reopen (lead)
```

Moves marked "lead" need someone who may assign stories. The assignee can make the others too. The contract only describes
this; #15 enforces it.

| Decision | Choice | Why |
|---|---|---|
| Statuses and moves (author) | v1's five statuses and eight moves | They worked in v1. The label "Release" became "Stop work", because it could be read as shipping |
| Extra story fields (author) | Blocked flag with a reason, and due date | A blocked story stays in its column, so blocked is not a status |
| Board columns (author) | One per story status; can be renamed, reordered and hidden | A move on the board is always a change of status |
| Audit log (author) | A database trigger refuses update, delete and truncate | A bug in one service cannot rewrite the history |
| Ids in the audit log | No foreign keys | An entry must outlive the user or project it names |
| Activity and audit log | Two tables | Activity is for the team and goes with the story. The audit log is permanent |
| Story and task numbers | A counter on the project and on the story | The number of a deleted story is never used again |
| Order of cards and tasks | A decimal `rank` | A card fits between two others by changing one row |
| Edits at the same time | Update inputs carry the `version` they are based on | #21 can refuse an outdated edit instead of overwriting newer work |
| Audit `client` | Text in the database, checked by the contract | #17 adds chat clients without a migration |

## How to run and use it

To update an existing local database, run this in `v2/`:

```bash
npm install
npm run db:migrate
npm run db:seed
```

The seed also adds the board to a demo project that was seeded before. A project that has a board is left alone.

Check a move, and name a story:

```ts
import { findTransition, storyKey } from '@adlc/contracts'

findTransition('ready', 'in_progress') // { label: 'Start', by: 'assignee', ... }
findTransition('draft', 'done') // undefined: not allowed
storyKey('DEMO', 42) // 'DEMO-42'
```

`CreateStoryInputSchema` needs only a title. It also cleans up labels: "Needs Migration" becomes `needs-migration`.

**When you write stories or tasks (#21):** raise `next_story_number` or `next_task_number` and insert the row in one
transaction, and add 1 to `version` with every change. When you unblock a story, clear its reason too; the database
refuses a reason on a story that is not blocked.

## Traceability

| # | Source | Criterion | Implementation | Proof | Status |
|---|---|---|---|---|---|
| 1 | #51 | The six tables exist | `schema.ts`, migrations `0003` and `0004` | `migrate.db.test.ts`: exact table list | Done |
| 2 | #51 | Stories have a per-project number, status, priority, assignee, labels, acceptance criteria and timestamps | `stories` | `stories.db.test.ts`: unique numbers; `contracts.db.test.ts`: every field | Done |
| 3 | #51 | Tasks are native children of a story and can link to a GitHub issue | `story_tasks`, `IssueLinkSchema` | `stories.db.test.ts`: deleted with the story; `contracts.db.test.ts`: a task with an issue | Done |
| 4 | #51 | Board columns and ordering are persisted; one default board per project | `project_boards`, `stories.rank`, `project_boards_one_default_per_project` | `stories.db.test.ts`: a second default is refused; `seed.db.test.ts`: columns keep their order | Done |
| 5 | #51 | Enums for status, priority and activity kind; transition rules in contracts | `STORY_TRANSITIONS`, `findTransition` and the lists in contracts | `migrate.db.test.ts`: exact enum values; `stories.test.ts`: every pair of statuses | Done |
| 6 | #51 | Contracts export create, update and transition inputs and story DTOs | `stories.ts`, `tasks.ts` | `stories.test.ts`, `contracts.db.test.ts` | Done |
| 7 | #51 | Indexes support board queries and the my-stories view | `stories_project_id_status_rank_idx`, `stories_assignee_id_status_idx` | `migrate.db.test.ts`; query plans on 20,000 stories use both | Done |
| 8 | #65 | `audit_log` is append-only | Migration `0004_audit_log_append_only.sql` | `audit.db.test.ts` | Done |

The acceptance criteria of #65 itself stay open until #8 is done.

## Test report

Run on 2026-12-22 at `6c6de56` in a clean clone with Node 24.22.2, using the commands from `ci.yml`. Several commands ran at
the same time, so each time is higher than it would be alone.

| Command | Result | Time |
|---|---|---|
| `npm ci` | Pass | 23 s |
| `npm run lint` | Pass | 10 s |
| `npm run typecheck` | Pass | 23 s |
| `npm test` | 170 of 170 pass | 8 s |
| `npm run build` | Pass | 8 s |
| `npm run db:migrate` and `db:seed`, twice each | Pass; the same row counts as after one run | 18 s |
| `npm run test:db` | 59 of 59 pass | 14 s |
| `npm run db:generate -w @adlc/api` | Pass; nothing left to generate | 2 s |
| `uv sync --locked` | Pass | 10 s |
| `ruff check`, `ruff format --check` | Pass | under 1 s |
| `uv run mypy` | Pass | 13 s |
| `uv run pytest` | 12 of 12 pass | 5 s |

Checked by hand on the branch:

- A database migrated and seeded by the code before this work gained the new tables and the board. Its existing users,
  members, projects, agents and workflows did not change.
- With 20,000 stories in 20 projects, Postgres used the board index for a sorted column and the assignee index for my
  stories.

| Test file in `v2/` | What it proves |
|---|---|
| `packages/contracts/src/stories.test.ts` (new) | Allowed moves, valid inputs, label clean-up, real calendar dates, issue links, board columns |
| `apps/api/src/db/stories.db.test.ts` (new) | Unique numbers, priority order, blocked reasons, one default board, deletion rules |
| `apps/api/src/db/audit.db.test.ts` (new) | The audit log refuses changes, and its entries outlive what they name |
| `apps/api/src/db/contracts.db.test.ts` (extended) | Rows of every new table match the contracts, and a run with a story and task |
| `apps/api/src/db/seed.db.test.ts` (extended) | The default board, kept edits, older databases |
| `apps/api/src/db/migrate.db.test.ts` (extended) | The new tables, enums and indexes |

To rerun them: `npm test`, and `npm run test:db` with the database running.

## Known limitations and follow-ups

- **No endpoints yet.** #21 adds them, with the inputs to assign a story, move a card and edit a board.
- **Nothing writes the audit log yet.** #16 does.
- **The owner of the database can still switch the audit trigger off.** It protects against mistakes in the code, not
  against an administrator. A separate database role for the services would close this gap; no issue covers it yet.
- **The database does not check that a run's task belongs to the run's story.** The code that creates runs must (#24, #29).
- **GitHub issues are not synced.** The columns for the title and state of a linked issue exist, but no issue covers filling
  them. #40 covers repository files only.
- **No comments on stories.** No issue asks for them.
