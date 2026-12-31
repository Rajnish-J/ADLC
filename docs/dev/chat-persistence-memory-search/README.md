# Chat persistence and embeddings-backed memory search

## Overview

ADLC can now keep conversations with the assistants and search a project's memory by meaning as well as by words. This
is the storage and service layer. No new HTTP route or screen ships here: the assistants
([#17](https://github.com/Rajnish-J/ADLC/issues/17)) and the memory endpoints
([#22](https://github.com/Rajnish-J/ADLC/issues/22)) build on it.

- Spec: [#67 AI assistants and model provider](https://github.com/Rajnish-J/ADLC/issues/67). It stays open for #17.
- Sub-issue: [#18 Chat persistence and embeddings-backed memory search](https://github.com/Rajnish-J/ADLC/issues/18).
- Branch: `feat/chat-persistence-memory-search`, from `develop`.
- Builds on the [AI model client](../ai-model-client/README.md) (#52) and the
  [memory schema](../memory-and-repository-schema/README.md) (#8).

## What was built

### #18, commit `6a639f8`

| Part | Where | What it does |
| --- | --- | --- |
| Chat tables | `apps/api/src/db/schema.ts`, migration `0012_chat` | `chat_sessions` and `chat_messages` |
| Chat contracts | `packages/contracts/src/chat.ts` | Sessions, messages, assistants and their inputs |
| Chat store | `apps/api/src/chat/store.ts` | Sessions and messages, private to their owner |
| Search contracts | `packages/contracts/src/memory.ts` | Search input, result, score and match |
| Memory search | `apps/api/src/memory/search.ts` | Keyword, or keyword and vector merged |
| Reindex | `apps/api/src/memory/reindex.ts`, `cli.ts` | `npm run memory:reindex` |
| AI settings loader | `packages/core/src/env.ts` | `loadAiSettings()`, for the command |

Paths are relative to `v2/`.

## Files changed

| Area | Files |
| --- | --- |
| API | `apps/api/src/chat/store.ts`, `apps/api/src/memory/` (`search.ts`, `reindex.ts`, `cli.ts`, `embedding.ts`, `present.ts`) |
| Database | `apps/api/src/db/schema.ts`, `db/explain.ts`, `db/cli.ts`, `migrations/0012_chat.sql` and its snapshot |
| Contracts and core | `packages/contracts/src/` (`chat.ts`, `memory.ts`, `index.ts`), `packages/core/src/env.ts` |
| Scripts | `package.json`, `apps/api/package.json` |
| Tests | `chat/store.db.test.ts`, `memory/search.db.test.ts`, `memory/reindex.db.test.ts`, `chat.test.ts`, `memory.test.ts`, `env.test.ts`, `migrate.db.test.ts`, `auditCoverage.test.ts`, `permissionChecks.test.ts` |
| Docs | [ADR 0010](../../adr/0010-role-based-access-control.md), [contracts reference](../../api/contracts.md), `services/orchestrator/SCHEMA.md` |

## Architecture and decisions

```mermaid
flowchart LR
  later["Assistants (#17)"] -.-> store["chat/store.ts"]
  routes["Memory endpoints (#22)"] -.-> search["memory/search.ts"]
  cli["memory:reindex"] --> reindex["memory/reindex.ts"]
  store --> db[("Postgres + pgvector")]
  search --> db
  reindex --> db
  search --> ai["AiClient"]
  reindex --> ai
```

### Chat

- The tables are `chat_sessions` and `chat_messages`, because `sessions` already holds web sign-ins.
- A message has the shape the AI client sends: `role`, `content`, `toolCalls` and `toolCallId`, plus free `metadata`
  for things such as approval cards. No vendor SDK's message type is stored.
- Each message has a position (`seq`) in its session. An append locks the session row, so two writers cannot take the
  same position, and the messages of one call are saved all or none.
- `assistant` is a text column, checked by the contract, so a new assistant needs no migration.
- Only the owner reaches a session. To anyone else it does not exist (404). A session can only be about a project its
  owner may see.

### Memory search

- **Two searches.** Keyword search always runs. With `AI_EMBEDDING_MODEL` set, a vector search runs too.
- **Merged by rank** (reciprocal-rank fusion), so an item that is not embedded yet is still found by its words.
  Vector-only search was rejected for that reason.
- **Score** is from 0 to 1 and follows the order of the results. It ranks one search; it is not a similarity and cannot
  be compared between searches.
- **Match** is `keyword`, `semantic` or `both`. Where an item came from is its own `source` field.
- **Relevance.** A vector match needs a cosine similarity of at least 0.3, and vectors written by another model are
  ignored.
- **Fallback.** A refused request, a vector of the wrong length or 5 seconds without an answer give a keyword search
  (`mode: "keyword"`). The `onFallback` option lets a caller log it.
- **Filtered index scans** use `hnsw.iterative_scan`, so a small project is not crowded out of the shared index by a
  large one.
- Without a `status` filter, only accepted and proposed items are returned.

### Guard tests

The audit and permission guard tests gained two exceptions, approved by the author and explained in
[ADR 0010](../../adr/0010-role-based-access-control.md): a person's own chats, and the reindex, which runs without a
signed-in person and writes only vectors.

## How to run and use it

No new variable is needed. Semantic search uses the settings of the [AI model client](../ai-model-client/README.md):
`AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL` and `AI_EMBEDDING_MODEL`. The model must give 1536-dimension vectors.

```bash
cd v2
npm run db:migrate              # adds the chat tables
npm run memory:reindex          # embeds new and changed items
npm run memory:reindex -- --force   # embeds every item again
```

The command embeds accepted and proposed items of every project, 64 at a time, and saves each batch. If the provider
fails, run it again: it carries on. Without an embedding model it says so and exits with code 1.

Run it after adding or editing memory, and after changing `AI_EMBEDDING_MODEL`.

In code (the caller checks first that the person may see the project):

```ts
const { mode, results } = await searchMemory(db, ai, projectId, { q: 'how are amounts stored' })
```

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #18 | Tables and contracts for chat sessions and messages | `schema.ts`, `0012_chat.sql`, `chat.ts`, `chat/store.ts` | `store.db.test.ts`, `chat.test.ts`, `migrate.db.test.ts` | Done |
| 2 | #18 | pgvector when embeddings are configured, keyword otherwise | `memory/search.ts` | `search.db.test.ts` | Done |
| 3 | #18 | A reindex command embeds existing items in batches | `memory/reindex.ts`, `memory/cli.ts` | `reindex.db.test.ts`; command run against a fake provider: 150 items in batches of 64, 64 and 22 | Done |
| 4 | #18 | Results include score and source | `MemorySearchResultSchema`, `search.ts` | `search.db.test.ts`, `memory.test.ts` | Done |
| 5 | #18 | Tests cover both search modes and the reindex job | | `search.db.test.ts`, `reindex.db.test.ts` | Done |
| 6 | #67 | No Azure env var or SDK is imported | #52 | `tests/no-azure.test.ts` | Done earlier |
| 7 | #67 | Chat streams and calls tools against a fake provider | The client does (#52); there is no chat yet | Waits for #17 | Open |
| 8 | #67 | Memory search works with and without embeddings | `memory/search.ts` | `search.db.test.ts` | Done |
| 9 | #67 | Assistants cannot bypass approval cards | Not built | Waits for #17 | Open |

## Test report

Run on 2026-12-24, Windows, Node with the `pgvector/pgvector:0.8.0-pg16` container. All passed.

| Command (in `v2/`) | Result |
| --- | --- |
| `npm ci` | Passed |
| `npm run lint` | Passed |
| `npm run typecheck` | Passed |
| `npm test` | 696 tests in 43 files |
| `npm run build` | Passed |
| `npm run db:migrate` and `npm run db:seed`, twice | Passed |
| `npm run test:db` | 356 tests in 30 files |
| `npm run db:generate -w @adlc/api` | No new migration |
| `npm run docs:lint`, `npm run docs:api:check` | Passed |
| `ruff check`, `ruff format --check`, `mypy` (in `services/orchestrator`) | Passed |
| `pytest` (in `services/orchestrator`) | 57 tests |

The CI link check (lychee) was not run locally.

| New or changed test | What it proves |
| --- | --- |
| `chat/store.db.test.ts` | Order, tool calls, privacy, project visibility, concurrent and all-or-none appends |
| `memory/search.db.test.ts` | Both modes, merging, match and score, filters, project isolation, each fallback |
| `memory/reindex.db.test.ts` | Batches, skipping, staleness after an edit or a model change, `--force`, resuming |
| `chat.test.ts`, `memory.test.ts` | The new contracts refuse bad input |
| `env.test.ts` | `loadAiSettings()` needs only the AI variables |
| `migrate.db.test.ts` | The new tables and enum exist |
| `auditCoverage.test.ts`, `permissionChecks.test.ts` | Every other file that writes is still checked |

To run the database tests, start Postgres with `npm run db:up` and then `npm run test:db`. If port 5432 is taken, set
`POSTGRES_PORT` and point `DATABASE_URL` at it.

## Known limitations and follow-ups

- Nothing embeds an item when it is written. Until the next reindex, a new item is found only by keyword, and an edited
  one still matches by the meaning of its old text. #22 could embed on write.
- `searchMemory()` checks no permissions. #22 must, before it calls it.
- Chat has no HTTP routes and no drafts (#17). Sessions cannot be deleted, only archived, and the list holds the 100
  last used.
- Embeddings were tested against the fake provider, not a real one.
