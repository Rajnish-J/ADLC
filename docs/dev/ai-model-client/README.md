# Provider-agnostic AI model client

## Overview

ADLC can now talk to any model provider that speaks the OpenAI Chat Completions format, and never depends on Azure.
This is the base for chat, the specialist assistants, memory search and the workflow quality gate. None of those is
built yet. What ships here is the client they use and the model list for the picker.

- Spec: [#67 AI assistants and model provider](https://github.com/Rajnish-J/ADLC/issues/67). It stays open for
  [#17](https://github.com/Rajnish-J/ADLC/issues/17) and [#18](https://github.com/Rajnish-J/ADLC/issues/18).
- Sub-issue: [#52 Provider-agnostic OpenAI-compatible model client](https://github.com/Rajnish-J/ADLC/issues/52).
- Branch: `feat/ai-model-client`, from `develop`.
- Decision record: [ADR 0007](../../adr/0007-ai-provider.md). Provider research:
  [#50](../../research/50-langgraph-checkpointing-and-providers.md).

## What was built

### #52, commit `c8561de`

| Part | Where | What it does |
| --- | --- | --- |
| API client | `apps/api/src/ai/client.ts` | Streaming chat with tool calls, embeddings, the model list |
| Orchestrator client | `services/orchestrator/app/ai/client.py` | Streaming chat with tool calls, for the gate |
| Wire format | `ai/wire.ts` and `ai/wire.py` | The request body, the event-stream parser and provider differences |
| Route | `GET /api/v1/ai/models` | The model picker's list |
| Contract | `packages/contracts/src/ai.ts` | `AiModelsSchema` |

Paths are relative to `v2/`.

## Files changed

| Area | Files |
| --- | --- |
| API | `apps/api/src/ai/` (`client.ts`, `wire.ts`, `errors.ts`, `routes.ts`), `app.ts`, `server.ts`, `tsconfig.json` |
| Contracts | `packages/contracts/src/ai.ts`, `index.ts` |
| Orchestrator | `app/ai/`, `pyproject.toml`, `uv.lock` |
| Tests | `apps/api/src/ai/` (`client.test.ts`, `routes.db.test.ts`, `fakeProvider.ts`), `services/orchestrator/tests/` (`test_ai_client.py`, `fake_provider.py`), `tests/ai-stream-cases.json`, `tests/no-azure.test.ts` |
| Docs | [ADR 0007](../../adr/0007-ai-provider.md), [contracts reference](../../api/contracts.md), [USAGE](../../USAGE.md) |

## Architecture and decisions

```mermaid
flowchart LR
  subgraph API
    routes["GET /ai/models"] --> ts["client.ts"]
    later["Chat and memory (#17, #18)"] -.-> ts
  end
  subgraph Orchestrator
    gate["Gate (#32)"] -.-> py["client.py"]
  end
  ts --> provider["OpenAI-compatible provider"]
  py --> provider
```

- **One client per language.** Chat and memory run in the TypeScript API and the gate runs in the Python
  orchestrator. Both clients follow the same rules, and `tests/ai-stream-cases.json` is run against both. Change the
  two `wire` files together. Leaving Python to #32 was the smaller option and was not chosen.
- **No vendor SDK.** The clients use `fetch` and `httpx2`. `httpx2` moved from a development dependency to a runtime
  dependency of the orchestrator.
- **Common subset only.** `tool_choice` is `auto` or absent. No `temperature`, `strict`, `response_format`, `n`,
  `seed` or message names are sent. Tool-call pieces are joined by `index`, and usage is read from whichever chunk
  has it.
- **A cut-off answer is an error**, so half an answer is never treated as a whole one.
- **The key stays on the server.** Redirects are not followed. Errors carry a code and the HTTP status, never the
  key, the prompt or the provider's text.
- **Silence, not length, times out.** A request fails after 60 seconds without data. The time the caller spends
  between two events does not count. The model list gives up after 5 seconds.
- **Embeddings are optional.** Vectors are requested in batches of 64 with `dimensions: 1536`. A server that refuses
  `dimensions` is asked again without it. A vector of another length turns embeddings off until restart.
- **Five variables, no more.** Separate embedding address and key were considered for providers without embeddings,
  and left out.

## How to run and use it

Set these in `v2/.env`. The first three go together; with none of them, AI is off.

| Variable | Meaning |
| --- | --- |
| `AI_BASE_URL` | The provider's OpenAI-compatible address, such as `http://localhost:11434/v1` |
| `AI_API_KEY` | The key. Local servers that ignore it still need some value |
| `AI_CHAT_MODEL` | The default model, passed through as written |
| `AI_EMBEDDING_MODEL` | Optional. Must give vectors of 1536 numbers |
| `AI_CONTEXT_WINDOW` | Optional. A token budget for conversations |

`GET /api/v1/ai/models` needs a signed-in person or an access token.

```json
{ "configured": true, "models": [{ "id": "llama3" }], "defaultModel": "llama3", "contextWindow": 8192 }
```

- Without AI it answers `200` with `configured: false`, an empty list and nulls.
- The default model is always listed and the embedding model is not. If the provider has no model list, only the
  default is offered.

In API code:

```ts
const ai = requireAi(createAiClient(config.ai)) // 503 ai_not_configured when AI is off
for await (const event of ai.streamChat({ system, messages, tools })) {
  // text, tool_call, then done
}
```

In the orchestrator, `create_ai_client(config.ai)` returns `None` when AI is off, and `chat` or `stream_chat` do the
work. Check a tool call's `arguments` against the tool's schema before using them; the client does not.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #52 | Config: the five `AI_*` variables | `packages/core/src/env.ts`, `app/config.py` (from #3), used by both clients | `tests/env-cases.json`, `client.test.ts` | Done |
| 2 | #52 | One client with streaming and tool calls, ready for chat, memory and the gate | `ai/client.ts`, `ai/client.py` | `client.test.ts`, `test_ai_client.py` | Done |
| 3 | #52 | A model-list endpoint powers the picker | `ai/routes.ts` | `routes.db.test.ts` | Done |
| 4 | #52 | Missing config is a clear state, not a crash | `createAiClient`, `requireAi`, `ai/routes.ts`, `create_ai_client` | `client.test.ts`, `routes.db.test.ts`, `test_ai_client.py` | Done |
| 5 | #52, #67 | No Azure variable or SDK is imported | No such dependency or setting | `tests/no-azure.test.ts` | Done |
| 6 | #52 | Tests run against a local fake server | `fakeProvider.ts`, `fake_provider.py` | The tests above | Done |
| 7 | #67 | Chat streams and calls tools against a fake provider | Client only; there is no chat yet | None | Open (#17, #18) |
| 8 | #67 | Memory search works with and without embeddings | Client only | None | Open (#18) |
| 9 | #67 | Assistants cannot bypass approval cards | Not built | None | Open (#17) |

The wording of criterion 2 on #52 was changed with the author's approval. It said the client "is used by chat,
memory and the gate", which cannot be met before #17, #18 and #32 exist, and they were waiting for #52.

## Test report

Run on 2026-12-24 at `c8561de`, all passing. `npm` commands run in `v2/`, `uv` commands in
`v2/services/orchestrator/`.

| Command | Result |
| --- | --- |
| `npm run lint` | Pass |
| `npm run typecheck` | Pass |
| `npm test` | 42 files, 687 tests passed |
| `npm run build` | Pass |
| `npm run db:migrate` and `db:seed`, twice | Pass |
| `npm run test:db` | 27 files, 332 tests passed |
| `npm run db:generate -w @adlc/api` | No schema changes |
| `npm run docs:lint` and `docs:api:check` | Pass |
| `uv sync --locked` | Pass |
| `uv run ruff check .` and `ruff format --check .` | Pass |
| `uv run mypy` | No issues in 20 files |
| `uv run pytest` | 57 passed |

New tests:

- `client.test.ts`: the request body, stream parsing, refusals, redirects, timeouts, cancelling, embeddings and the
  model list.
- `routes.db.test.ts`: sign-in is required, the not-configured answer, the list and its fallback, and that the key and
  address are never returned.
- `test_ai_client.py`: the same request and stream cases for Python, plus refusals, redirects and timeouts.
- `tests/no-azure.test.ts`: no Azure import, package or setting in v2.

## Known limitations and follow-ups

- No real provider was tried. Every test uses a fake server.
- Nothing calls the clients yet except the model list. Chat, memory and the gate come with #17, #18 and #32.
- Checking tool arguments against their schema and asking the model again belong to #17.
- With one `AI_BASE_URL`, a provider without embeddings leaves memory search on keywords.
- The Python client has no embeddings or model list, because the gate needs neither.
