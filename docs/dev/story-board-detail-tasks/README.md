# Story board, story detail and tasks

## Overview

The Stories tab of a project was a read-only list, and a story had no page. Now the tab is a board, every story has its
own page, and a team can plan, move and complete work in the browser. The pages follow what others do, live.

- Spec: [#70](https://github.com/Rajnish-J/ADLC/issues/70), Web application
- Sub-issue: [#35](https://github.com/Rajnish-J/ADLC/issues/35)
- Branch: [`feat/story-board-detail-tasks`](https://github.com/Rajnish-J/ADLC/tree/fe7ce72308229bd5e61a30519cbc788650f9cb14)

## What was built

Commit [`2a453e0`](https://github.com/Rajnish-J/ADLC/commit/2a453e0), plus the commits that add these docs. The API,
contracts and database are unchanged: [#21](../stories-tasks-boards-endpoints/README.md) already had the endpoints.

| Area | What |
| --- | --- |
| Board, `/projects/:key` | A column per board column. Cards are dragged by mouse, touch or keyboard, only into columns the person may use |
| Story, `/projects/:key/stories/:number` | Description, criteria to tick, tasks, assignee, details, activity, linked issues, and a button per allowed move |
| Forms | Create and edit in a dialog, a bottom sheet on phones |
| Live refresh | The board, the story page and the dashboard |
| Dashboard | "My stories" links to the story instead of its project |

## How it fits together

```mermaid
flowchart LR
  P["/projects/:key"] -->|GET board| API
  P --> B[StoryBoard] -->|POST move| API
  P --> F[StoryFormDialog] -->|POST story| API
  S["/projects/:key/stories/:number"] -->|GET story, tasks, activity, members| API
  S --> V[StoryView] -->|PATCH, transition, pickup, assign, tasks| API
  V --> F
  API -->|SSE /events| L[liveEvents] -->|router.refresh| P
  L -->|router.refresh| S
```

- **The server renders, the browser asks for it again.** There is no client cache. `useApiAction` makes one change, then
  calls `router.refresh()`. Its `busy` lasts until the new data is there, so the next change has the right version.
- **Optimistic changes undo themselves.** `useOptimistic` shows the move only while the transition runs. If the API
  refuses, the card is back without any rollback code, and a toast shows the API's message.
- **`board.ts` has the rules, without React:** which columns take a card, what to send, and how the board looks after it.
  It uses `findTransition` and `canTransitionStory` from the contracts, as the API does. The API has the last word.
- **Dropping a ready story that nobody has into In progress picks it up**, for whoever dragged it, leads included. That
  is a rule of the API. A toast says so.
- **`boardKeys.ts` moves a card with the arrow keys.** The helper of dnd-kit is made for single lists, and moved cards
  to the wrong place on a board.
- **The lifted card is rendered in `document.body`.** The blurred panels around the board would otherwise shift it.
- **Live events carry no data**, so each one only causes a refresh, at most every 250 ms. A page also refreshes once when
  it connects, because events before that are not repeated. During a drag the refresh waits.
- **Forms keep their own state** and the version they opened with. A refresh never changes what someone is typing.

## Decisions

| Decision | Why |
| --- | --- |
| `@dnd-kit/core`, `@dnd-kit/sortable` and `react-day-picker`, but no `react-hook-form` | The design system names all of them; the existing forms are plain React. Chosen by the author |
| A story is a full page, not a side sheet | Easy to link to, with room for tasks and activity. Chosen by the author |
| The dashboard refreshes live too | It was a known limitation of #34. Chosen by the author |
| Linked issues are read-only | Adding and removing them belongs with work items, #39 |
| Browser tests run one at a time | They share a dev server that compiles on demand. In parallel, a click came before its page was ready |

Changes to earlier behaviour, both approved: the read-only story list is gone, so its tests moved to `board.test.ts`, and
dashboard stories link to their own page.

## Files changed

| Path | Content |
| --- | --- |
| `v2/apps/web/src/app/(app)/projects/[key]/` | Board, its rules, keyboard movement, story form |
| `v2/apps/web/src/app/(app)/projects/[key]/stories/[number]/` | The story page and its parts |
| `v2/apps/web/src/hooks/`, `v2/apps/web/src/lib/` | `useApiAction`, `useLiveRefresh`, `callApi`, `liveEvents`, `calendarDate` |
| `v2/apps/web/src/components/` | `DatePicker`, `LiveRefresh`, `StoryChips`, and the calendar and popover primitives |
| `v2/e2e/stories.spec.ts`, `v2/playwright.config.ts` | Browser test, one worker |
| `v2/apps/web/package.json`, `v2/package-lock.json` | Three new libraries |

## Run it

Set up `v2/.env` and the database with the [install guide](../../INSTALL.md), then from `v2/`:

```sh
npm run dev:api
npm run dev:web
```

Open `http://localhost:3000/projects/DEMO`. Sign in as Asha Admin or Owen Owner to create stories, or as Devi Developer to
pick one up. There are no new environment variables and no migration.

By keyboard: focus the handle of a card, press Space, move with the arrow keys, and press Space to drop or Escape to
cancel.

`npm run test:e2e` creates two projects in the database of `v2/.env` on every run, and projects cannot be deleted. Point
`DATABASE_URL` at another migrated and seeded database to keep yours clean.

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #35 | Kanban board with drag between statuses and optimistic update | `StoryBoard.tsx`, `board.ts`, `boardKeys.ts`, `use-api-action.ts` | `board.test.ts`, `boardKeys.test.ts`; `stories.spec.ts` drags by mouse and keyboard; touch and the return of a refused card by manual browser check | Done |
| 2 | #35 | Story detail with acceptance criteria, tasks, assignee, activity and transitions | `stories/[number]/` | `story.test.ts`, `stories.spec.ts`; assigning, and editing and deleting tasks by manual browser check | Done |
| 3 | #35 | Create and edit story forms with validation | `StoryFormDialog.tsx`, `storyForm.ts` | `storyForm.test.ts`; `stories.spec.ts` creates; editing and an edit conflict by manual browser check | Done |
| 4 | #35 | Live refresh from SSE | `liveEvents.ts`, `use-live-refresh.ts` | `liveEvents.test.ts`; a second window in `stories.spec.ts` | Done |
| 5 | #35 | E2E covers create, move and complete a story | `v2/e2e/stories.spec.ts` | Passes locally; runs in the `Browser` CI job | Done |
| 6 | #70 | Sign in with Google and GitHub from the browser | `server/auth/` | Stubbed providers only, never real credentials | Open |
| 7 | #70 | Core journey: project, story, run, approve | Project and story parts | Needs #38 | Open |
| 8 | #70 | Controls are permission-gated | Story controls added here | `board.test.ts`, `story.test.ts`, `storyForm.test.ts`; the other controls come with #36 to #39 | Open |

## Test report

| Command (in `v2/` unless noted) | Result |
| --- | --- |
| `npm ci --dry-run` | pass, the lock file is in step |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass |
| `npm test` | 1067 passed, 73 files |
| `npm run test:db`, as two shards | 476 passed, 37 files |
| `npm run test:e2e` | 2 passed |
| `npm run db:migrate` and `db:seed`, twice | pass |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` in `services/orchestrator` | pass |
| `pytest` in `services/orchestrator` | not run locally: a Windows Application Control policy blocks the Postgres driver. No Python changed; CI runs it |

New and changed tests:

| File | Proves |
| --- | --- |
| `board.test.ts` | Columns per role and status, what a drop asks for, the board after a move, cards, empty state |
| `boardKeys.test.ts` | Where each arrow key takes a card |
| `storyForm.test.ts` | Limits and messages, what is sent, the fields a developer cannot change |
| `story.test.ts` | Moves per role, a sentence for every activity kind, older activity with a live refresh, each part filled and empty |
| `liveEvents.test.ts` | Which events concern which page, one refresh for several events, reconnecting |
| `callApi.test.ts`, `calendarDate.test.ts` | Answers and problems of a call; dates without time zones |
| `project.test.ts`, `dashboard.test.ts` (changed, approved) | The story list moved to `board.test.ts`; stories link to their page |
| `e2e/stories.spec.ts` | Create with a validation error, move by mouse and keyboard, tick, add a task, complete, and a second window that follows |

Checked by hand in Chromium, not in a repository test: touch dragging, a refused move going back, assigning, editing, an
edit conflict, editing and deleting tasks, and the pages at 360, 768 and 1440px as an admin and as a developer.

## Known limitations and follow-ups

- After an edit conflict the typed text stays, but saving needs the form to be opened again.
- A keyboard user hears the ids of cards while moving them, not their names. dnd-kit takes custom announcements.
- Each open tab holds one event stream. Browsers allow about six connections per site over HTTP/1.1, so many open tabs
  need HTTP/2 in front of the web app.
- The board loads every story of the project. The API does not page it.
- The server logs "The destination stream errored while writing data" when a page is left during a refresh. It comes from
  Next.js and harms nothing.
- Runs still link to their project until [#38](https://github.com/Rajnish-J/ADLC/issues/38).
