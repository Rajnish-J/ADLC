# Specialist assistant framework

## Overview

People can now work with ADLC by chatting. Ten assistants answer questions, prepare new work as drafts and propose
changes. An assistant cannot change anything on its own: a person submits each draft and approves each change. This is
the API layer. The chat screen is [#39](https://github.com/Rajnish-J/ADLC/issues/39).

- Spec: [#67 AI assistants and model provider](https://github.com/Rajnish-J/ADLC/issues/67). This was its last open
  sub-issue.
- Sub-issue: [#17 Specialist assistant framework](https://github.com/Rajnish-J/ADLC/issues/17).
- Branch: [`feat/specialist-assistant-framework`](https://github.com/Rajnish-J/ADLC/tree/0603c4c7f592b1ad084cc8dd2680dc42766abcfc),
  from `develop`.
- Builds on the [AI model client](../ai-model-client/README.md) (#52) and
  [chat persistence](../chat-persistence-memory-search/README.md) (#18).

## What was built

### #17, commit `8dd6aa5`

Paths are relative to `v2/apps/api/`.

| Part | Where | What it does |
| --- | --- | --- |
| Assistants | `src/chat/assistants.ts`, `catalog/assistants/*.md` | Tools, draft kind, step limit and instructions of each assistant |
| Tools | `src/chat/tools/` | Read, draft and write tools that call the existing services |
| Tool filter | `src/chat/toolset.ts` | Offers only what the person's role allows, and says why the rest is missing |
| Engine | `src/chat/engine.ts`, `prompt.ts` | Runs an answer: prompt, model, tools, saving and streaming |
| Approval cards | `src/chat/approvals.ts` | Signs and checks cards |
| Drafts | `src/chat/submit.ts`, `store.ts`, migration `0013_chat_drafts` | Keeps drafts and creates their content on submit |
| Routes | `src/chat/routes.ts` | Everything under `/api/v1/chat` |
| Read services | `src/memory/service.ts`, `src/repos/service.ts` | Memory and repository lookups, with the project access check |

| Assistant | Drafts | Can propose changes to |
| --- | --- | --- |
| `default`, `portfolio`, `memory`, `repos` | Nothing | Nothing: they only read |
| `projects` | A project | Project settings, members, archiving |
| `workflows` | A workflow | Workflows and the default workflow |
| `agents` | An agent | Agents, and turning them on or off |
| `skills` | A skill | Skills |
| `stories` | Stories with tasks | Stories, their status and assignee, tasks |
| `runs` | Nothing | Starting and cancelling runs |

## Files changed

| Area | Files (relative to `v2/`) |
| --- | --- |
| Chat | `apps/api/src/chat/`, `apps/api/catalog/assistants/` |
| Services | `apps/api/src/memory/service.ts`, `apps/api/src/repos/service.ts` |
| Existing API code | `app.ts` (registers the routes), `audit/record.ts` (`chatClientOf`), `auth/access.ts` (`findProjectById`) |
| Database | `db/schema.ts`, `migrations/0013_chat_drafts.sql` and its snapshot, `services/orchestrator/SCHEMA.md` |
| Contracts | `packages/contracts/src/chat.ts`, `activity.ts`, and the generated [reference](../../api/contracts.md) |
| Web | `apps/web/src/server/auth/forward.ts` |
| Packages | `apps/api/package.json`, `package-lock.json`: `zod` is now a direct dependency of the API |
| Tests | `chat/{toolset,approvals,prompt,chat.db}.test.ts`, `chat.test.ts`, `session.test.ts`, `migrate.db.test.ts` |

## Architecture and decisions

```mermaid
sequenceDiagram
  actor Person
  participant API
  participant Model
  Person->>API: POST /sessions/:id/turns
  API->>Model: Conversation and the tools this person may use
  Model-->>API: Call of a write tool
  API-->>Person: Signed card, answer ends
  Note over API: Nothing has changed
  Person->>API: POST /sessions/:id/approvals with the signature
  API->>API: Check signature, claim card once, check role
  API->>API: Run the stored call, write the audit entry
  API->>Model: Result
  Model-->>Person: Rest of the answer
```

### Why the model cannot bypass a card

1. The engine never runs a write tool during an answer. It stores the call and sends a card.
2. The signature covers the chat, the person, the call, the assistant, the tool, the project, the exact arguments and
   the expiry. It goes to the person's client and never to the model.
3. Approval runs the **stored** call. Changed arguments, someone else's card and a second answer are refused.
4. The role is checked again on approval, and the service that makes the change checks it once more.
5. No tool can submit a draft. Submitting needs the version the person reviewed.

### Decisions by the author

| Topic | Decision |
| --- | --- |
| Memory and repos assistants | Read-only. Writes come with #22 and #40 |
| Signing key | Derived from `ORCHESTRATOR_TOKEN` with HKDF, so there is no new setting |
| Audit | The recorded client is `web:chat`, `extension:chat` or `api:chat` |
| Web proxy | Only the two chat streaming routes may outlive the 30 second limit |
| Existing items | Changed through cards. Only new items are drafted |
| Open cards | A new message rejects them, so a chat never gets stuck |
| Run steps | No tool approves one. That sign-off stays with a person outside chat |
| `ask_user` and `handoff` tools | Left out. Assistants ask in plain text and name the right specialist |
| Definitions | Metadata in TypeScript and instructions in Markdown, like the built-in agents |

Cards expire after one hour. That value was chosen during implementation and is `CARD_LIFETIME_MS` in `approvals.ts`.

Related decisions: [ADR 0007, AI provider](../../adr/0007-ai-provider.md) and
[ADR 0010, access control](../../adr/0010-role-based-access-control.md).

## How to run and use it

```bash
cd v2
npm run db:migrate    # adds chat_drafts
```

Set `AI_BASE_URL`, `AI_API_KEY` and `AI_CHAT_MODEL`, as for the [AI model client](../ai-model-client/README.md). Without
them, a message answers 503 `ai_not_configured`. Set `ORCHESTRATOR_TOKEN` too: without it the signing key lasts only as
long as the API process, so a restart makes the open cards' signatures invalid until the chat is reloaded.

| Route under `/api/v1/chat` | Purpose |
| --- | --- |
| `GET /assistants?project=KEY` | The assistants, and which tools this person can use |
| `GET /sessions`, `POST /sessions` | List and start chats |
| `GET /sessions/:id`, `PATCH /sessions/:id` | Messages, drafts and open cards; rename, archive or switch assistant |
| `POST /sessions/:id/turns` | Send a message. The answer is an event stream |
| `POST /sessions/:id/approvals` | Approve or reject a card. The answer is an event stream |
| `PATCH /drafts/:id` | Edit a draft |
| `POST /drafts/:id/submit`, `POST /drafts/:id/discard` | Create what is in it, or throw it away |

The stream sends `text`, `tool_call`, `tool_result`, `approval_required`, `draft`, `done` and `error` events. The
[contracts reference](../../api/contracts.md) has every shape.

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #17 | The ten assistants | `chat/assistants.ts`, `catalog/assistants/` | `toolset.test.ts`: "are the agreed ones" | Done |
| 2 | #17 | Tools are filtered by the caller's permissions | `chat/toolset.ts` | `toolset.test.ts`: "follow their role"; `chat.db.test.ts`: "are offered by role", "that were not offered do nothing" | Done |
| 3 | #17 | New artifacts are drafted, and created only after Review and submit | `tools/draft.ts`, `chat/submit.ts` | `chat.db.test.ts`: "creates nothing until the person submits it", "is refused when it changed after the review" | Done |
| 4 | #17 | Changes need a signed card the model cannot bypass | `chat/approvals.ts`, `chat/engine.ts` | `chat.db.test.ts`: "an approval card" (13 tests); `approvals.test.ts` | Done |
| 5 | #17 | Every change is audited as `web:chat` or `extension:chat` | `chatClientOf()` in `audit/record.ts` | `chat.db.test.ts`: "names the web app and the extension in the audit log" | Done |
| 6 | #17 | Tests cover filtering, draft submit and approval enforcement | | The tests in rows 2 to 4 | Done |
| 7 | #67 | No Azure env var or SDK is imported | #52 | `tests/no-azure.test.ts` | Done earlier |
| 8 | #67 | Chat streams and calls tools against a fake provider | `chat/engine.ts`, `chat/routes.ts` | `chat.db.test.ts`: "streams text and is kept", "looks things up over several steps" | Done |
| 9 | #67 | Memory search works with and without embeddings | #18 | `search.db.test.ts` | Done earlier |
| 10 | #67 | Assistants cannot bypass approval cards | As row 4 | As row 4 | Done |

## Test report

Run on 2026-12-24 on Windows, with Postgres in Docker. The final result of every command is a pass.

| Command (in `v2/`) | Result |
| --- | --- |
| `npm run lint`, `npm run typecheck` | Passed |
| `npm test` | 728 tests in 46 files, 16 s |
| `npm run test:db` | 392 tests in 31 files, 86 s |
| `npm run build` | Passed |
| `npm run db:migrate` and `npm run db:seed`, twice, on a new database | Passed |
| `npm run db:generate -w @adlc/api` | No new migration |
| `npm run docs:lint`, `npm run docs:api:check` | Passed |
| `ruff check`, `ruff format --check`, `mypy` (in `services/orchestrator`) | Passed |
| `pytest` (in `services/orchestrator`) | 57 tests, 17 s |

- **First attempts that failed.** The database tests, `mypy` and `pytest` failed at first because of the machine, not
  the code: Docker was stopped, and Windows Smart App Control blocked two libraries for a short time. They passed when
  run again without any change.
- **Fewer workers.** Both test suites ran with `--maxWorkers=2`, because the machine has little memory.
- **Not run locally.** `npm ci` was only a dry run, and the CI link check (lychee) was not run.
- **Run by hand.** During implementation, the built API ran against a fake model: a draft made a story only after
  submit, and a status changed only after approval.

| New or changed test | What it proves |
| --- | --- |
| `toolset.test.ts` | The ten assistants load, four only read, every write tool names a permission, and tools follow the role |
| `approvals.test.ts` | A signature covers every part of the card and survives a restart with the same secret |
| `prompt.test.ts` | Results stay with their calls, and whole old turns are dropped first |
| `chat.db.test.ts`, "an answer" | Streaming, several steps, step limit, provider failure and a person who leaves |
| `chat.db.test.ts`, "tools" | Tools that were not offered, bad arguments and hidden projects are refused |
| `chat.db.test.ts`, "an approval card" | Nothing changes before approval; forged, changed, repeated and expired answers fail; a lost role counts |
| `chat.db.test.ts`, "a draft" | One submit creates it once; stale, unfinished and other people's drafts are refused |
| `chat.db.test.ts`, "chats" | Only the owner can list, change and archive a chat |
| `chat.test.ts` (contracts) | Every draft kind has a schema |
| `session.test.ts` (web) | Chat answers outlive the 30 second limit, and other requests do not |
| `migrate.db.test.ts` | The `chat_drafts` table exists |

To run the tests again, start Postgres with `npm run db:up`, then `npm test` and `npm run test:db`. For the chat tests
only: `npx vitest run --config vitest.db.config.ts chat.db`.

## Known limitations and follow-ups

- **Waits for the orchestrator (#31, #69).** Creating or changing workflows, agents and skills, and starting or
  cancelling runs, answers 503 until it serves those actions. A draft stays open and can be submitted later.
- **One API process.** The lock that allows one answer at a time in a chat is in memory, so it does not hold across
  several API processes. A card can still be used only once, because that is claimed in the database.
- **Not tried with a real provider.** All tests use the fake one.
- **Still to come.** The chat screen (#39), and changes to memory (#22) and repositories (#40) from chat.
