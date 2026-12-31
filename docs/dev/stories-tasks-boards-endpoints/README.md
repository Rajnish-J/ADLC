# Stories, tasks and boards endpoints

- **Spec:** [#68 API gateway](https://github.com/Rajnish-J/ADLC/issues/68)
- **Sub-issue:** [#21 Stories, tasks and boards endpoints](https://github.com/Rajnish-J/ADLC/issues/21)
- **Branch:** [`feat/stories-tasks-boards-endpoints`](https://github.com/Rajnish-J/ADLC/tree/45ef004715b2c90765f4b3f0e6a00e408479f326)

## Overview

The gateway could manage projects and members, but had no way to plan or move work. This change adds the routes for
stories, their tasks, activity and issue links, and the project board. The web story board
([#35](https://github.com/Rajnish-J/ADLC/issues/35)) and the extension views
([#44](https://github.com/Rajnish-J/ADLC/issues/44)) are built on them. There is no new user interface here, and no
database migration: the tables came with [#51](https://github.com/Rajnish-J/ADLC/issues/51).

## What was built

### #21: Stories, tasks and boards ([`bba1610`](https://github.com/Rajnish-J/ADLC/commit/bba1610))

- Story list, create, get, update, transition, assign, pick up and board move.
- Task list, create, update and delete.
- Issue links on a story: add and remove.
- Story activity, paged from the newest.
- The default board: read with its stories and links, and change its name and columns.
- `GET /me/stories`: the caller's stories across projects.
- A new permission, `board.edit`, and a new live event, `story.changed`.

## Files changed

| Area | Files |
| --- | --- |
| Contracts | `v2/packages/contracts/src/`: `stories.ts`, `tasks.ts`, `boards.ts`, `activity.ts`, `events.ts`, `rbac.ts` |
| API | `v2/apps/api/src/stories/`: `routes.ts`, `service.ts`, `tasks.ts`, `links.ts`, `board.ts`, `activity.ts`, `common.ts`, `present.ts`, `rank.ts` |
| Existing API files | `app.ts` (registers the routes), `projects/service.ts` (shares its lock and audit entry) |
| Tests | `stories/*.db.test.ts`, `packages/contracts/src/board.test.ts`, `rbac.test.ts`, `v2/tests/apiProject.ts` |
| Docs | `docs/api/contracts.md` (generated), [ADR 0010](../../adr/0010-role-based-access-control.md), this page, `docs/DEVELOPMENT.md`, `docs/wayfinder/` |

## Architecture and decisions

```mermaid
flowchart LR
  Client --> Routes[stories/routes.ts]
  Routes -->|validated input| Service[story, task, link and board services]
  Service -->|one transaction| Lock[lock project] --> Check[assertCan]
  Check --> Write[write] --> Record[recordAudit and activity]
  Service -->|after commit| Bus[EventBus] --> Stream[GET /api/v1/events]
```

- **One change at a time per project.** Every change locks the project row first. That keeps story and task numbers
  unique, ranks distinct and role checks current, so v1's separate advisory lock is not needed.
- **Numbers are never reused.** They come from counters on the project and the story.
- **Card order.** A story has a fractional rank. A drop takes the midpoint of its neighbours, and the ranks of the
  project are spread out again when a gap gets too small. Reordering does not change the story's version.
- **Versions.** Updates, transitions and assignment send the version they are based on, and get 409 for an older one.
  Pick-up and board moves do not.
- **Audit and activity.** The audit log is kept for good, so it records that a description, acceptance criteria or
  blocker reason changed, not the text. Board changes are audited but belong to no story, so they add no activity.

Decisions made by the author:

- Assigning a `ready` story starts it, and unassigning an `in_progress` one makes it `ready` again, as in v1. Stopping
  work also clears the assignee.
- An assigned developer may change the description, labels, blocker and whether a criterion is met. The title,
  priority, due date and criteria text need `story.assign`. Sending a value unchanged is allowed.
- Changing a board needs the new `board.edit` (org admin, owner, lead). Reusing `project.update` was rejected, as it
  would leave leads out.
- Activity and issue links were added to the scope, because the story page needs them.

## How to run and use it

Set up as in the [README](../../../README.md), then from `v2/` run `npm run db:migrate`,
`npm run db:seed` and `npm run dev:api`. No new setting or dependency. All routes start with `/api/v1`.

| Route | Who |
| --- | --- |
| `GET /projects/:key/stories`, `GET .../stories/:number` | any member |
| `POST .../stories` | lead and above |
| `PATCH .../stories/:number` | lead and above; the assigned developer, for some fields |
| `POST .../:number/transition` | by the move: lead and above, or also the assigned developer |
| `POST .../:number/assign` | lead and above |
| `POST .../:number/pickup` | developer and above, on a `ready` story nobody has |
| `POST .../:number/move` | as a reorder, transition or pick-up |
| `GET .../:number/activity`, `GET .../:number/tasks` | any member |
| `POST`, `DELETE .../:number/links` | whoever may edit the story |
| `POST .../:number/tasks`, `PATCH`, `DELETE .../tasks/:task` | whoever may edit the story |
| `GET /projects/:key/board` | any member |
| `PATCH /projects/:key/board` | lead and above |
| `GET /me/stories` | any signed-in person |

An org admin may do all of these in every project. A project the caller may not see answers 404.

For example, with a personal access token:

```bash
curl -X POST http://localhost:4000/api/v1/projects/DEMO/stories \
  -H "authorization: Bearer $PAT" -H 'content-type: application/json' \
  -d '{"title":"Sign in","acceptanceCriteria":["Works with Google"]}'

curl -X POST http://localhost:4000/api/v1/projects/DEMO/stories/1/move \
  -H "authorization: Bearer $PAT" -H 'content-type: application/json' \
  -d '{"to":"ready"}'
```

| Refusal | Status and code |
| --- | --- |
| A move the status rules do not allow | 409 `illegal_transition` |
| An older version | 409 `version_conflict` |
| Pick-up of a story that is not free | 409 `not_available` |
| A reorder next to a card that left the column | 409 `board_changed` |
| An issue linked twice | 409 `already_linked` |

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #21 | Story list, create, get, update, transition, assign and pickup | `stories/service.ts`, `routes.ts` | `stories.db.test.ts` | Done |
| 2 | #21 | Task list, create, update and delete as story children | `stories/tasks.ts` | `tasks.db.test.ts` | Done |
| 3 | #21 | Board read/update with columns, ordering and external links | `board.ts`, `rank.ts`, `links.ts` | `board.db.test.ts`, `stories.db.test.ts` (moves), `tasks.db.test.ts` (links) | Done |
| 4 | #21 | My-stories endpoint across projects | `listMyStories` in `service.ts` | `board.db.test.ts` | Done |
| 5 | #21 | Validation via contracts; permissions via #15 | `parse()` in `routes.ts`, `assertCan` and `canTransitionStory` in the services | role tests in all three files, `permissionChecks.test.ts` | Done |
| 6 | #21 | Tests cover transitions, illegal moves and role boundaries | | every pair of statuses and each role in `stories.db.test.ts` | Done |
| 7 | #21 | Mutations write audit entries with `recordAudit()` | the four writing services | audit assertions in all three files, `auditCoverage.test.ts` | Done |
| 8 | #68 | Every endpoint validates with `packages/contracts` | so far: the endpoints of #19 to #21 | waits for #22 to #25 | Partial |
| 9 | #68 | Permissions are enforced in services | so far: the same | waits for #22 to #25 | Partial |
| 10 | #68 | Errors use one envelope | `errors.ts` handles every route | orchestrator error mapping comes with #23 and #24 | Partial |

#68's fourth criterion, live events only for authorized subscribers, was met by an earlier change. Story events use the
same stream and the same check.

## Test report

Run on 2026-12-24, on Windows, with Postgres 16 (pgvector) in a temporary container.

| Command (from `v2/`) | Result |
| --- | --- |
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm test` | pass: 37 files, 616 tests |
| `npm run build` | pass |
| `npm run db:migrate` and `db:seed`, twice | pass |
| `npm run test:db` | pass: 22 files, 285 tests |
| `npm run db:generate -w @adlc/api` | no schema changes |
| `npm run docs:lint`, `npm run docs:api:check` | pass |
| `uv sync --locked`, `ruff check`, `ruff format --check`, `mypy`, `pytest` | pass: 36 tests (in a Linux container) |
| `lychee --offline` on the docs | pass: 0 errors (in a container) |

`npm ci` was not rerun; the installed modules were used. One earlier run of `npm test` from Git Bash failed to load
every file with "Vitest failed to find the runner"; later runs passed without a code change.

New and changed tests:

- `stories.db.test.ts`: numbering, updates and their limits, every status pair, assignment, concurrent pick-up, moves,
  activity pages, hidden and archived projects.
- `tasks.db.test.ts`: task changes, numbers not reused, assignee and developer limits, issue links.
- `board.db.test.ts`: reading and changing the board, and that my-stories leaves out projects the caller left or that
  are archived.
- `board.test.ts`: the new input schemas and the `story.changed` event.
- `rbac.test.ts`: the expected row for `board.edit`.

To run the database tests, start Postgres (`npm run db:up`), then `npm run test:db`.

## Known limitations and follow-ups

- Removing a project member leaves their stories and tasks assigned to them.
- A lead may move an unassigned story to `in_progress`, and it stays unassigned.
- Stories cannot be deleted, a project shows one board, and the story and board lists are not paged.
- Finishing a story proposes nothing to project memory yet.
- Issue links are stored as sent. Their title and state stay empty until the GitHub integration syncs them.
