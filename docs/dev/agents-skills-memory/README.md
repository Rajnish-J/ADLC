# Agents, skills and memory

## Overview

The API could already manage a project's agents, skills and memory, but the web app only showed two read-only lists,
and nothing for skills. Now a team can inspect all three in the browser, and those who may can curate them. The API also
gained one route, to accept or reject memory that was proposed.

- Spec: [#70](https://github.com/Rajnish-J/ADLC/issues/70), Web application
- Sub-issue: [#37](https://github.com/Rajnish-J/ADLC/issues/37)
- Branch: [`feat/agents-skills-memory`](https://github.com/Rajnish-J/ADLC/tree/00ffe89e461ba9fb7cfcd9a719f1ebdf0c98c696)

## What was built

Commit [`a6f4bd1`](https://github.com/Rajnish-J/ADLC/commit/a6f4bd1), plus the commits that add these docs.

| Page, under `/projects/:key` | What |
| --- | --- |
| `/agents` | The agents with their source, and a switch to turn each on or off. Filters: source, stage, state |
| `/skills` | The skills with their source, and a filter for it. It belongs to the Agents tab |
| `/agents/:id`, `/skills/:id` | Everything about one entry, with its instructions as plain text, and Edit |
| `/memory` | Search, filters, new items, and per item: edit, pin, accept, reject, archive |

### The new route

`POST /api/v1/projects/:key/memory/:id/decision` takes `{ "accepted": true, "comment": "optional" }` and returns the
item. The status becomes `accepted` or `rejected`, and the item keeps who decided, when and why.

| Case | Answer |
| --- | --- |
| Not a lead, owner or org admin, even on their own story | 403 `forbidden` |
| The item is not proposed | 409 `memory_not_proposed` |
| No such item or project, or not a member | 404 `not_found` |

It is audited as `memory.accepted` or `memory.rejected`, without the comment, and sends `memory.changed`. There is no
migration: the columns were there.

## How it fits together

```mermaid
flowchart LR
  A["/agents, /skills"] -->|GET| API[API]
  A -->|POST, PATCH, PUT enabled| API
  API -->|catalog changes| O[Orchestrator]
  M["/memory"] -->|GET list or search| API
  M -->|POST, PATCH, decision, archive| API
  API --> D[(Postgres)]
  O --> D
  API -. memory.changed .-> M
```

- **Rules without React** are in `agents/catalog.ts` and `memory/memory.ts`: filters, permissions, and how a form
  becomes what the API takes. The contracts validate it.
- **An edit sends only what changed.** The form compares with the entry as it was when it opened.
- **Filters live in the address.** A value that nothing can have counts as no filter. The catalog is filtered by the
  page, because the API returns all of it. Memory is filtered by the API.
- **With a text, `/memory` uses the search route**, otherwise the list. Both stop at 50 items, and the page says so.
- **Text from people and agents is shown as it is**, never as Markdown or HTML.
- **Shared parts for later forms:** `components/FormDialog.tsx`, `components/ChoiceSelect.tsx`, `lib/forms.ts`.

## Decisions

| Decision | Why |
| --- | --- |
| Accept and reject got a route | "Status controls" need it, and the API could only archive. Chosen by the author |
| Only those who curate decide | The contract says a proposed item waits for a lead |
| Entries can be created, not only edited | Only platform entries can be edited, so a new project would have none. Chosen by the author |
| Skills are inside the Agents tab | The spec lists no Skills tab, and the row of tabs is long on a phone. Chosen by the author |
| The slug is fixed after creation | Workflows refer to it |

Changes to earlier behaviour:

- `AgentRows` and `MemoryRows` left `lists.tsx`. Their cases in `project.test.ts` moved to the new test files. Approved
  by the author.
- The filters of the Activity page use the shared `ChoiceSelect`. They work the same, with less space under them.

## Files changed

| Path | Content |
| --- | --- |
| `v2/apps/web/src/app/(app)/projects/[key]/agents/`, `skills/` | Lists, detail, form, switch, filters |
| `v2/apps/web/src/app/(app)/projects/[key]/memory/` | List, form, actions, search and filters |
| `v2/apps/web/src/app/(app)/projects/[key]/activity/` | Sentences for the two new actions, shared select |
| `v2/apps/web/src/components/`, `lib/`, `hooks/` | Form parts, `ui/switch`, `PUT` calls, live refresh for memory |
| `v2/apps/api/src/memory/` | `decideMemory` and its route |
| `v2/packages/contracts/src/memory.ts` | `DecideMemoryInputSchema` |
| `v2/e2e/catalog-memory.spec.ts` | Browser test of the whole flow |
| `docs/api/contracts.md` | Generated |

## Run it

Set up `v2/.env` and the database with the [install guide](../../INSTALL.md), then from `v2/`:

```sh
npm run dev:api
npm run dev:web
npm run dev:orchestrator
```

Open `http://localhost:3000/projects/DEMO/agents`. Changes to agents and skills need the orchestrator. There are no new
environment variables. Search by meaning needs the `AI_*` settings; without them it uses keywords.

| Who | Agents and skills | Project memory | Story memory |
| --- | --- | --- | --- |
| Org admin, owner, lead | Change | Change and decide | Change and decide |
| Developer | Read | Read | Change on stories assigned to them |
| Viewer | Read | Read | Read |

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #37 | Catalog lists with source badges and filters | `agents/CatalogRows.tsx`, `CatalogFilters.tsx`, `catalog.ts` | `catalog.test.ts`; `catalog-memory.spec.ts` filters by state | Done |
| 2 | #37 | Agent and skill detail with edit | `agents/EntryView.tsx`, `EntryFormDialog.tsx` | `catalog.test.ts`; `catalog-memory.spec.ts` edits an agent. Only platform entries can be edited, a rule of the API | Done |
| 3 | #37 | Enable or disable an agent for the project | `agents/AgentSwitch.tsx` | `catalog.test.ts` per role; `catalog-memory.spec.ts` with a reload | Done |
| 4 | #37 | Memory list, create, search and status controls | `memory/`, `decideMemory` | `memory.test.ts`, `routes.db.test.ts`; `catalog-memory.spec.ts` creates, searches, pins and archives. Accept was checked by hand in the browser | Done |
| 5 | #37 | E2E covers enabling an agent and creating a memory item | `v2/e2e/catalog-memory.spec.ts` | Passed locally; runs in the `Browser` CI job | Done |
| 6 | #70 | Sign in with Google and GitHub from the browser | `server/auth/` | Stubbed providers only, never real credentials | Open |
| 7 | #70 | Core journey: project, story, run, approve | The web parts exist | A run cannot be started from the web, and no test takes one story through all of it | Open |
| 8 | #70 | Controls are permission-gated | Catalog and memory controls added here | `catalog.test.ts` and `memory.test.ts` per role. The remaining controls come with #39 | Open |

## Test report

| Command (in `v2/` unless noted) | Result |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass (17 s, 34 s, 18 s) |
| `npm test` | 1300 passed, 84 files, 12 s |
| `npm run test:db` on the hosted database | 482 passed, 37 files, 163 s. See the note |
| Browser tests | 5 passed, 2.4 min. Run from copies on port 3100, because another program used port 3000 |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` in `services/orchestrator` | pass |
| `pytest` in `services/orchestrator` on the hosted database | 447 passed, in three parts (359, 61 and 27) |

Note: in a first run of `test:db`, beside `pytest` and the browser tests, one test in `events.db.test.ts` failed. It waits
one second for a live event. This work does not touch that code. Without other load it passed five times in a row, and so
did the whole suite.

New and changed tests:

| File | Proves |
| --- | --- |
| `agents/catalog.test.ts` | Lists, badges, filters, form values, and the controls per role |
| `memory/memory.test.ts` | Items, filters, form values, and the controls per role and status |
| `lib/forms.test.ts` | Lists from text, changed values, messages and queries |
| `callApi`, `liveEvents` and `activity` tests (new cases) | `PUT`, the memory scope, the two sentences |
| `memory.test.ts` in the contracts (new case) | The body of a decision |
| `memory/routes.db.test.ts` (five new) | Accept, reject, audit without the comment, event, refusals, roles |
| `project.test.ts` (changed, approved) | The agent and memory cases moved to the new files |
| `e2e/catalog-memory.spec.ts` | Turn an agent off and on, create and edit an agent, create a skill, then create, search, pin and archive a memory item |

Checked by hand in Chromium: agents and memory as admin (360 and 1440px, light) and developer (360px, dark), the edit
dialog with a very long line, and a decision that a second person sees without reloading.

## Known limitations and follow-ups

- Nothing proposes memory yet, so Accept and Reject do not show up in normal use.
- A story item cannot be promoted to project memory, and an archived item cannot be restored.
- Lists stop at 50 memory items. The API has no paging for them.
- Agents and skills cannot be deleted. Their changes send no live event, so other people see them after a reload.
- The sidebar entries "Agents and skills" and "Memory" stay off: the API has no lists across projects.
