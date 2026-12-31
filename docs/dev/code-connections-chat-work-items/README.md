# Code browser, connections, chat and work items

## Overview

The API could already sync repositories, commit, and talk to assistants, but the web app showed one read-only repository
row, and "Soon" for Code and Chat. Now people can read and edit code, connect GitHub, chat with the assistants and see
their own work in the browser. This is the last sub-issue of the web application.

- Spec: [#70](https://github.com/Rajnish-J/ADLC/issues/70), Web application
- Sub-issue: [#39](https://github.com/Rajnish-J/ADLC/issues/39)
- Branch: [`feat/code-connections-chat-work-items`](https://github.com/Rajnish-J/ADLC/tree/c03665d63723ae8a5e06c0aeee8c41bce38eabdc)

## What was built

Commit [`c704113`](https://github.com/Rajnish-J/ADLC/commit/c704113), plus the commits that add these docs.

| Page | What |
| --- | --- |
| `/projects/:key/code` | Link, sync and unlink a repository. Browse branches and files, edit, save drafts, compare, commit, create a branch |
| `/code` | The linked repositories of every project |
| `/settings/connections` | GitHub tokens of the organization: list, add, remove. Org admins only |
| `/account` | Profile: name, GitHub account, sign out |
| `/chat`, `/chat/:id` | Conversations with the assistants, approval cards and drafts |
| `/work-items` | My stories by status, and my tasks, with filters |

### The new route

`GET /api/v1/me/tasks` returns the tasks assigned to the caller, in active projects they can see. Each has its
`projectKey`, `storyKey`, `storyNumber` and `storyTitle`. The order is project key, story number, then the order in the
story. It only reads, and there is no migration.

## How it fits together

```mermaid
flowchart LR
  B[Browser] --> P["Web app, /api/v1 proxy"]
  P --> A[API]
  A --> D[(Postgres: files, drafts, chats)]
  A -->|commit, branch| G[GitHub]
  A -->|chat| M[AI provider]
  A -. "chat answer, streamed" .-> B
  A -. repo.changed .-> B
```

- **Rules without React** are in `code.ts`, `chat.ts`, `workItems.ts`, `connections.ts` and `account.ts`.
- **Monaco is bundled**, with only its editor worker, and loads when a file is opened. Nothing comes from a CDN.
- **Typed text is kept outside the open file.** It survives a look at another file, a failed save and a live refresh.
  Leaving the page with unsaved text asks first.
- **Files come from the synced copy in Postgres.** Opening a branch for the first time asks the API to load it.
- **A chat answer is an overlay** on the saved messages. When the stream ends, the page reads the saved conversation and
  drops the overlay. After Stop, it waits until the partial answer is saved.
- **A message the API did not take goes back into the box**, for example while another answer is running.
- **Approval cards show the exact input** and send back the signature of the API. An expired card can only be rejected.
- **Text from a model is shown as plain text**, never as Markdown or HTML.

## Decisions

| Decision | Why |
| --- | --- |
| Work items are my stories and my tasks | Tasks needed the new route. Chosen by the author |
| Link, sync and unlink are on the Code tab | Without them nobody could get code into the app. Chosen by the author |
| Drafts can be reviewed, submitted and discarded | To change one, tell the assistant. Chosen by the author |
| Settings are the profile and Git connections | No organization admin page. Chosen by the author |
| `monaco-editor` without a React wrapper | One dependency, and no loader that uses a CDN |
| The browser tests use a fake AI provider | They never reach a real one, and the answers are always the same |

Changes to earlier behaviour, all approved by the author:

- `RepositoryRow` left `lists.tsx`. Its cases in `project.test.ts` moved to `code.test.ts`.
- In the phone dock, Chat replaces Appearance, which stays in the menu and the settings.
- `/account` keeps its address and is now the first settings tab.
- `playwright.config.ts` starts the fake AI provider and points the API at it.
- `useLeaveGuard` moved to `src/hooks/`, unchanged.

## Files changed

| Path | Content |
| --- | --- |
| `v2/apps/web/src/app/(app)/projects/[key]/code/`, `code/` | Code tab, and the list of repositories |
| `v2/apps/web/src/app/(app)/chat/` | Conversations, cards, drafts |
| `v2/apps/web/src/app/(app)/account/`, `settings/connections/`, `work-items/` | Profile, connections, work items |
| `v2/apps/web/src/lib/`, `hooks/`, `components/` | Chat stream, error details of a call, `repo` live scope, confirm dialog, navigation |
| `v2/apps/api/src/stories/`, `v2/packages/contracts/src/tasks.ts` | `GET /me/tasks` and its contract |
| `v2/e2e/`, `v2/playwright.config.ts` | Browser test, fake AI provider, a linked repository without GitHub |
| `docs/api/contracts.md` | Generated |

## Run it

Set up `v2/.env` and the database with the [install guide](../../INSTALL.md), then from `v2/`:

```sh
npm run dev:api
npm run dev:web
npm run dev:orchestrator
```

There are no new environment variables. Some features need optional ones:

| Feature | Needs |
| --- | --- |
| Chat | `AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL` |
| Saving a token | `REPO_CREDENTIAL_KEY` |
| Commit and new branch | `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `REPO_CREDENTIAL_KEY`, and a connected GitHub account |

Without them, chat says that it is not set up, and the dialogs show the reason the API gives.

| Who | Code | Git connections |
| --- | --- | --- |
| Org admin | Edit, sync, link, unlink | Manage |
| Owner | Edit, sync, link, unlink | No |
| Lead, developer | Edit, sync | No |
| Viewer | Read | No |

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #39 | Monaco read-only view with edit, draft, diff and commit | `projects/[key]/code/`: `CodeEditor.tsx`, `FilePane.tsx`, `CommitDialog.tsx` | `code.test.ts`; `code-chat.spec.ts` reads, edits, saves, reloads and compares. The API's `commit.db.test.ts` commits to a local git repository. No commit was made on GitHub from the browser | Done |
| 2 | #39 | Git connections page for GitHub tokens only | `settings/connections/` | `connections.test.ts` (only `kind: pat`), `connections.db.test.ts` in the API; `code-chat.spec.ts` opens the form. No real token was saved | Done |
| 3 | #39 | Chat with streaming, specialist switching, drafts and approve/reject cards | `chat/`, `lib/chatStream.ts` | `chat.test.ts`, `chatStream.test.ts`; `code-chat.spec.ts` does each of them against a fake AI provider | Done |
| 4 | #39 | Work items page and me/settings page | `work-items/`, `account/`, `GET /me/tasks` | `workItems.test.ts`, `account.test.ts`, `tasks.db.test.ts`; `code-chat.spec.ts` opens a task and changes the name | Done |
| 5 | #39 | E2E covers opening a file, saving a draft and sending a chat message | `v2/e2e/code-chat.spec.ts` | Passed locally; runs in the `Browser` CI job | Done |
| 6 | #70 | Controls are permission-gated | Code and connection controls added here, the others in #34 to #38 | Tests per role: `code`, `board`, `story`, `members`, `settings`, `catalog`, `memory`, `editor`, `run`. The connections page was checked by hand as admin, developer and viewer | Done |
| 7 | #70 | Sign in with Google and GitHub from the browser | `server/auth/` | Stubbed providers only, never real credentials | Open |
| 8 | #70 | Core journey: project, story, run, approve | Every part exists. A run starts from Chat, with the Runs assistant; there is no button for it | Every part is tested, but no test takes one story through all of it | Open |

## Test report

| Command (in `v2/` unless noted) | Result |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass (23 s, 29 s, 16 s) |
| `npm test` | 1372 passed, 90 files, 15 s |
| `npm run test:db` on the hosted database | 483 passed, 37 files, 161 s. See the notes |
| Browser tests | 8 passed, 4.9 min. Run from a copy on port 3100, because another program used port 3000 |
| `docs:lint`, `docs:api:check`, `rbac:check`, and no schema change without a migration | pass |
| `ruff check .`, `ruff format --check .`, `mypy` in `services/orchestrator` | pass |
| `pytest` in `services/orchestrator` on the hosted database | All 447 tests passed, but not in one run. See the notes |

Notes. This work does not touch the code behind either of them:

- `events.db.test.ts` waits one second for a live event. Beside the browser tests, two of its tests failed. Alone, the
  file failed once in three runs. The whole suite then passed.
- `test_runs_db.py` and `test_catalog_routes_db.py` failed at times with Windows error 10055, no free socket buffers, on
  a different test each time. `test_catalog_routes_db.py` passed when repeated. `test_runs_db.py` passed in three parts.

New and changed tests:

| File | Proves |
| --- | --- |
| `code/code.test.ts` | Address, branch choice, controls per role, unsaved text, conflicts, forms, and the moved repository cases |
| `chat/chat.test.ts` | Messages, the answer under way, cards, drafts and their links, text that is never HTML |
| `lib/chatStream.test.ts` | Streams cut anywhere, lost connections, Stop, and refusals |
| `account`, `connections` and `workItems` tests | Forms, results of connecting GitHub, token states, filters |
| `callApi`, `liveEvents`, `AppShell` and contract tests (new cases) | Error details, the `repo` scope, navigation, `MyTaskList` |
| `stories/tasks.db.test.ts` (new case) | `GET /me/tasks`: only mine, visible and active projects, order, 401 |
| `project.test.ts` (changed, approved) | The repository cases moved to `code.test.ts` |
| `e2e/code-chat.spec.ts` | A file from opening to a discarded draft; chat with Stop, specialists, cards and a draft; profile and connections. The first two also check that nothing leaves this machine |

Checked by hand in Chromium: every new page at 360, 768 and 1440px in light and dark, the Code tab and connections as
admin, developer and viewer, and the errors of commit and new branch without GitHub.

To rerun the browser test: `npm run test:e2e -- code-chat`. Stop an API that is already running first, because it may use
a real AI provider. The test then refuses to send anything.

## Known limitations and follow-ups

- Commits, branches, syncs and tokens were not tried against GitHub from the browser, nor chat against a real model.
- Only existing files can be edited. The API cannot create, rename or delete files.
- Drafts of an assistant cannot be edited by hand.
- There is no button to start a run. The Runs assistant in Chat can start one.
- Spec #70 stays open for real Google and GitHub sign-in, and for a test of the whole core journey.
- The new pages were not checked with the keyboard only.
- The dashboard shows six projects by name. On a shared database, projects left by `catalog-memory.spec.ts` push the demo
  project out, and then `projects.spec.ts` fails.
- The sidebar entries Stories, Workflows, Agents and skills, Memory and Activity stay off: the API has no lists across
  projects.
