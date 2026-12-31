# Memory endpoints

## Overview

Memory is what a team and its agents learn about a story or a project, kept so that later work can find it again. The
tables ([memory schema](../memory-and-repository-schema/README.md)) and the search
([chat persistence and memory search](../chat-persistence-memory-search/README.md)) existed, but no HTTP route reached
them and nothing could write an item. This work adds the routes, so that the web app (#37, #39) can list, write, archive
and search memory.

- Sub-issue: [#22 Memory endpoints](https://github.com/Rajnish-J/ADLC/issues/22)
- Parent spec: [#68 API gateway](https://github.com/Rajnish-J/ADLC/issues/68). #22 was its last open sub-issue.
- Branch: [`feat/memory-endpoints`](https://github.com/Rajnish-J/ADLC/tree/84c725e28da45455159bf24ab2b0fb73bf168ce4), from `develop`

## What was built

### #22 Memory endpoints (`6bac24e`)

| Route, under `/api/v1/projects/:key` | What it does | Success |
|---|---|---|
| `GET /memory` | Lists items. Filters: `scope`, `storyId`, `kind`, `status` | 200 |
| `GET /memory/search` | Searches. `q`, the same filters, and `limit` (1 to 50, default 20) | 200 |
| `POST /memory` | Writes a story item or a project item | 201 |
| `PATCH /memory/:id` | Changes the fields that are sent | 200 |
| `POST /memory/:id/archive` | Archives and unpins the item | 200 |

- The list shows accepted and proposed items unless a `status` is asked for, pinned ones first, then the most recently
  changed. It holds at most 50.
- A search says how it ran (`mode`: `keyword` or `hybrid`) and gives each result a score and how it was found.
- Every change is audited as `memory.created`, `memory.updated` or `memory.archived`. The entry holds the scope, kind,
  status, title and pin, never the content.
- A new live event, `memory.changed`, carries `projectKey`, `memoryId`, `storyNumber` (null without a story), `action`
  and `actorId`.

### Who may do what

| Action | Org admin, owner, lead | Developer | Viewer |
|---|---|---|---|
| List and search | yes | yes | yes |
| Write, change, archive a story item | yes | only on a story assigned to them | no |
| Write, change, archive a project item | yes | no | no |

Story items need `memory.write`, project items `memory.curate`
([ADR 0010](../../adr/0010-role-based-access-control.md)). An item whose story was deleted belongs to nobody, so only a
lead or higher can change it. Someone who is not a member gets 404.

### Refusals

| Case | Status and `error` |
|---|---|
| Invalid body or query, empty change, pinning a story item | 400 `invalid_request` |
| Not allowed | 403 `forbidden` |
| Project, story, run or item not found, including another project's | 404 `not_found` |
| Changing an archived item | 409 `memory_archived` |
| `runId` of a run on another story | 409 `run_of_another_story` |

Archiving an archived item returns it and records nothing.

## Files changed

| Area | Files |
|---|---|
| API | `apps/api/src/memory/routes.ts` (new), `memory/service.ts`, `app.ts` |
| Contracts | `packages/contracts/src/memory.ts` (query schemas), `events.ts` (`memory.changed`) |
| Tests | `apps/api/src/memory/routes.db.test.ts` (new), `packages/contracts/src/memory.test.ts`, `tests/apiProject.ts` (optional AI settings) |
| Docs | [Contracts reference](../../api/contracts.md), regenerated |

Paths are relative to `v2/`. No schema change, so no migration.

## Architecture and decisions

```mermaid
flowchart LR
  C[Web app, extension] --> R[memory/routes.ts]
  R --> S[memory/service.ts]
  S -- "lock, check, write, audit" --> D[(Postgres)]
  S -- after commit --> E[Event bus]
  S -- after commit --> A[Embedding provider]
  S -- search --> Q[memory/search.ts]
```

| Decision | Choice | Why |
|---|---|---|
| "Developers can write" (#22) | Story memory on their own stories only | Matches ADR 0010, so the permission matrix is unchanged. Project memory is given to every agent, so leads curate it |
| Legacy accept, reject, promote and context routes | Left out | #22 asks for list, create, update, archive and search |
| Embedding | On write, after the commit, for at most 5 seconds | A search by meaning finds the item at once. A provider problem never fails the write |
| Text changed while being embedded | The vector is dropped | It would describe the old text. `memory:reindex` fills it in |
| Audit content | Not recorded | The audit log cannot be deleted, and content can hold anything |

## How to run and use it

```bash
cd v2
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev:api
```

For search by meaning, set `AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL` and `AI_EMBEDDING_MODEL` in `v2/.env`. Without
them, search uses keywords.

```bash
BASE=http://localhost:4000/api/v1/projects/DEMO
AUTH="Authorization: Bearer $ADLC_TOKEN"           # a personal access token

curl -H "$AUTH" -H 'Content-Type: application/json' "$BASE/memory" \
  -d '{"title":"Money","content":"Amounts are stored in cents.","kind":"convention"}'
curl -H "$AUTH" "$BASE/memory/search?q=money&limit=5"
curl -H "$AUTH" "$BASE/memory?scope=project&kind=convention"
```

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #22 | List, create, update, archive and search | `memory/routes.ts`, `service.ts` | `routes.db.test.ts` | Done |
| 2 | #22 | Scope and kind filters; keyword and semantic search | `listProjectMemory`, `search.ts` | "filters by scope, story, kind and status", "finds a new item by words and by meaning" | Done |
| 3 | #22 | Viewers read, developers write | `assertMayWrite` | the `permissions` tests | Done |
| 4 | #22 | Tests cover filters, search and permissions | | `routes.db.test.ts` | Done |
| 5 | #68 | Every endpoint validates with `packages/contracts` | each `*/routes.ts` parses with a contract schema | route tests that expect 400; review of every route module | Done |
| 6 | #68 | Permissions are enforced in services | `auth/access.ts` in the services | `permissionChecks.test.ts`, each module's role tests | Done |
| 7 | #68 | Errors use one envelope | `errors.ts` | `errors.test.ts`, `ApiErrorSchema` in route tests | Done |
| 8 | #68 | SSE delivers to authorized subscribers only | `events/routes.ts` | `events.db.test.ts` | Done earlier |

## Test report

Run on 2026-12-25, with Postgres in Docker.

| Command (in `v2/`) | Result |
|---|---|
| `npm run lint` | pass, 15 s |
| `npm run typecheck` | pass, 24 s |
| `npm test` | 788 passed in 47 files, 12 s |
| `npm run build` | pass, 18 s |
| `npm run db:migrate`, `db:seed`, each twice | pass |
| `npm run test:db` | 414 passed in 32 files, 58 s |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `ruff check`, `ruff format --check`, `mypy` (orchestrator) | pass |
| `pytest` (orchestrator, in a Linux container) | 441 passed, 181 s |

On the Windows machine used, Application Control blocked the `psycopg` DLL, so `pytest` ran in
`ghcr.io/astral-sh/uv:python3.12-bookworm` with the repository mounted read-only. Before this work, one test in
`runs.db.test.ts` once hit its 5 second timeout; it passed in the later runs.

| Test | What it proves |
|---|---|
| `memory/routes.db.test.ts`, create | Both scopes, runs, audit without content, event, bad input |
| list, search | Order, each filter, hybrid and keyword search, a failing provider |
| update and archive | Partial change, re-embedding only on new text, archive once |
| permissions | Viewer, developer on own and other stories, deleted story, non-member |
| `memory.test.ts` | The query schemas and the `memory.changed` event |

To rerun: `npm run db:up`, then `npm test && npm run test:db`.

## Known limitations and follow-ups

- No accept or reject of proposed items, no promotion of a story item to project memory, no agent context endpoint.
- The assistants cannot write memory yet.
- The list has no paging past 50 items, and there is no route for one item.
- Updates have no version check: the last change wins.
- Embeddings were tested against the fake provider, not a real one.
