# Harness assignment protocol

## Overview

A workflow run hands each agent step to a coding agent in VS Code, such as Claude Code or Copilot (a *harness*).
Before this work a run reached an agent step and waited for ever. Now an open VS Code window says which harnesses it
has, takes the step, and hands in the result. A run whose harnesses no open window has is refused.

- Sub-issue: [#30 Harness assignment protocol](https://github.com/Rajnish-J/ADLC/issues/30)
- Parent spec: [#69 Orchestrator and workflow engine](https://github.com/Rajnish-J/ADLC/issues/69). This work covers
  **only #30**. Still open: catalog ownership (#31) and the gate evaluator (#32).
- Branch: [`feat/harness-assignment-protocol`](https://github.com/Rajnish-J/ADLC/tree/90a5d43124e4f8ad0b8e7feedbd26e229577a7d3)
- Background: [ADR 0008](../../adr/0008-orchestrator.md),
  [the run lifecycle](../run-lifecycle-durable-checkpoints/README.md),
  [the compiler](../workflow-spec-compiler/README.md) and [the gateway's run routes](../runs-approvals-sse/README.md)

## What was built

### #30 Harness assignment protocol (`a8b33d7`)

| Part | What changed |
|---|---|
| Presence | A new table, `harness_windows`, with the harnesses of each window and when it was last heard from |
| Assignments | An agent step creates one row in `step_assignments` per phase: `plan` and `execute` |
| Start and claim | Both answer 409 `missing_harnesses` unless an online window has every harness the workflow needs |
| Gateway | Four routes for a window, with contracts in `@adlc/contracts` |
| Recovery | The sweeper resends a saved result, fails steps of a window that is gone, and forgets old windows |
| Budget | The default time budget of a run went from 5 to 60 minutes |

## Files changed

| Area | Files (under `v2/`) |
|---|---|
| Orchestrator, new | `services/orchestrator/app/harness/` (`windows.py`, `assignments.py`, `routes.py`) |
| Orchestrator, changed | `app/runs/runner.py`, `store.py`, `sweeper.py`, `runtime.py`, `app/main.py`, `app/db/tables.py`, `SCHEMA.md`; `app/runs/hooks.py` removed |
| Database | `apps/api/src/db/schema.ts`, `migrations/0014_harness_windows.sql` and its snapshot |
| Gateway | `apps/api/src/harness/routes.ts` (new), `runs/routes.ts`, `runs/service.ts`, `orchestrator/client.ts`, `app.ts` |
| Contracts | `packages/contracts/src/runs.ts`, `workflowSpec.ts`; `docs/api/contracts.md` regenerated |
| Assistant | `apps/api/catalog/assistants/workflows.md` (the budget) |
| Tests | `test_harness_db.py` (new), `test_run_routes.py`, `test_run_routes_db.py`, `live_runs.py`, `runs.db.test.ts`, `migrate.db.test.ts`, `runs.test.ts` |

32 files, +7,112 / −42 in the implementation commit. About 5,500 of the added lines are the migration snapshot.

## Architecture and decisions

```mermaid
sequenceDiagram
  participant W as VS Code window
  participant G as Gateway
  participant O as Orchestrator
  W->>G: PUT harness-windows (every 15 s)
  G->>O: heartbeat
  Note over O: start and claim need one online window with every harness
  O->>O: agent step creates an assignment, the graph waits
  W->>G: POST next (harness)
  G->>O: next
  O-->>W: assignment, handoff, wait or done
  W->>G: POST submit (result)
  G->>O: submit
  O->>O: save the result, then resume the graph
```

**Which harness a step needs.** The one its node names (`data.harness`), otherwise the harness of the run. A workflow
without agent steps needs no window.

**Which window counts.** One window must have them all; two windows do not add up. A run that names a window
(`clientId`) is checked against that window, and a claim against the window that claims. A window is online for
45 seconds after its last heartbeat.

**Handoff.** A harness asks for the next step with its own id. When the only open step belongs to another harness, the
answer is `handoff` with the harness to open, and the one that asked ends its turn. The extension
([#44](https://github.com/Rajnish-J/ADLC/issues/44)) acts on that answer.

**Exactly once.** `(run_id, step_id, phase)` is unique, so a step that is asked for again after a crash creates nothing.
Asking for the next step again returns the same assignment. Sending the same result again changes nothing.

**Crash after a result.** The result is committed before the graph resumes. The sweeper sends it again while the step
is still running and, for a plan, has no plan yet.

**Offline windows.** A step fails when its window has been silent for 10 minutes, counted from the later of the last
heartbeat and the creation of the assignment. Signing off clears the harnesses but keeps the row, so the same
10 minutes apply.

**Permissions.** Only the person who started a run, from the window that claimed it, takes and submits its steps. The
gateway also checks `run.start` again. The gateway writes nothing for these calls; the history is in the run's events,
not in the audit log.

Decisions the author made:

| Question | Chosen |
|---|---|
| Where online windows are kept | A new table, rather than memory: it survives restarts and more than one replica |
| Which layers | Orchestrator and gateway, so the extension can use it directly |
| When `missing_harnesses` is checked | At start and at claim |
| Time limits | 60 minute default budget, and fail a step after 10 minutes offline |

**No separate cancel route.** When a run ends, its open assignments become `cancelled`. A harness that cannot do a step
submits `error`, which fails the run.

## How to run and use it

No new settings. After pulling, migrate and seed, so the built-in workflows get the new budget. A workflow that someone
saved keeps its own budget.

```bash
# from v2/
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev:api
npm run dev:orchestrator
```

All routes are under `/api/v1` and take a session or a personal access token.

| Route | Body | Answer |
|---|---|---|
| `PUT /harness-windows/:clientId` | `{"harnesses": ["claude-code"]}` | 204 |
| `DELETE /harness-windows/:clientId` | | 204 |
| `POST /projects/:key/runs/:id/next` | `{"clientId", "harness"}` | `assignment`, `handoff`, `wait` or `done` |
| `POST /projects/:key/runs/:id/assignments/:assignmentId/submit` | `clientId` and `plan`, `output` or `error` | 204 |

An execution may also send `model`, `skillsUsed`, `changedFiles`, `toolCalls`, `tokensIn` and `tokensOut`.

| Refusal | Code |
|---|---|
| 409 | `missing_harnesses` (with `details.missing`), `not_claimed`, `other_window`, `not_delivered`, `wrong_phase`, `already_submitted`, `run_ended` |
| 403 | `forbidden`: someone else's run |
| 404 | `not_found` |

The schemas are in [the contract reference](../../api/contracts.md).

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #30 | Create, deliver, submit and cancel step assignments | `harness/assignments.py`, `runs/store.py` (`end_run`) | `test_a_step_is_planned_and_executed_through_its_assignments`, `test_asking_for_a_step_again_creates_one_assignment`, `test_a_cancelled_run_takes_its_assignments_with_it` | Done |
| 2 | #30 | Steps may pin a harness; unpinned steps use the run harness | `harness/windows.py` (`required_harnesses`), compiler | `test_the_next_step_of_another_harness_is_a_handoff`, `test_a_run_needs_a_window_with_every_harness` | Done |
| 3 | #30 | A run starts only if one online window has every required harness | `windows.py` (`require_harnesses`), `runner.py` | `test_two_windows_do_not_add_up_and_a_silent_one_does_not_count`, `test_the_window_that_claims_must_have_every_harness` | Done |
| 4 | #30 | Missing harnesses return 409 `missing_harnesses` | as 3 | `test_a_window_carries_a_run_out`, `runs.db.test.ts` (passed through the gateway) | Done |
| 5 | #30 | Handoff ends the current harness turn | `assignments.py` (`next_assignment`) | `test_the_next_step_of_another_harness_is_a_handoff` | Done: the signal. The extension acts on it (#44) |
| 6 | #30 | Tests cover pinned, unpinned and missing harnesses | — | `test_harness_db.py` | Done |
| 7 | #69 | Per-step harness pinning works | as 2 | as 2, and the end-to-end check below | Done |
| 8 | #69 | A run survives an orchestrator restart | #29 | [the run lifecycle](../run-lifecycle-durable-checkpoints/README.md#traceability) | Done (ticked earlier) |
| 9 | #69 | Every node runs as a real LangGraph node | #28 | [the compiler](../workflow-spec-compiler/README.md#traceability) | Done (ticked earlier) |
| 10 | #69 | Gate verdicts are stored without Foundry | — | — | Open (#32) |

## Test report

Run on 2026-12-25 on `a8b33d7`, on Windows with a fresh database in `pgvector/pgvector:0.8.0-pg16`. The Python checks
ran in `uv:python3.12-bookworm-slim`, because Windows Application Control blocked the `psycopg` library. `test:db` ran
one file at a time with longer timeouts, because the machine was short of memory.

| Job | Command | Result |
|---|---|---|
| JavaScript | `npm ci` | pass, 58 s |
| JavaScript | `npm run lint` | pass, 8 s |
| JavaScript | `npm run typecheck` | pass, 16 s |
| JavaScript | `npm test` | **783 passed**, 46 files, 10 s |
| JavaScript | `npm run build` | pass, 12 s |
| JavaScript | `db:migrate` and `db:seed`, twice each | pass |
| JavaScript | `npm run test:db -- --maxWorkers=1 --hookTimeout=180000 --testTimeout=90000` | **394 passed**, 31 files, 119 s |
| JavaScript | `db:generate`, then no difference in `apps/api/migrations` | pass |
| Docs | `npm run docs:lint`, `npm run docs:api:check` | pass |
| Docs | `lychee --offline` | 0 errors |
| Python | `uv sync --locked` | pass |
| Python | `uv run ruff check .` and `ruff format --check .` | pass, 53 files |
| Python | `uv run mypy` | pass, 52 files |
| Python | `uv run pytest` | **349 passed**, 57 s |
| Image | `docker build` of the orchestrator | pass |

**End to end**, with the real gateway, the built orchestrator image and a fresh database. A two-step workflow with one
step pinned to `copilot` was refused with no window (`claude-code` and `copilot` missing) and with only `claude-code`
(`copilot` missing). With both it was started and claimed, then went through plan, approval, execution, `handoff` to
`copilot` and the second step, and ended `completed`.

### New and changed tests

`test_harness_db.py` (new, real Postgres):

| Test | What it proves |
|---|---|
| `test_a_run_needs_a_window_with_every_harness` (3) | Pinned and unpinned steps, and which harnesses are reported missing |
| `test_two_windows_do_not_add_up_and_a_silent_one_does_not_count` | One window, online and signed in, must have them all |
| `test_the_window_that_claims_must_have_every_harness` | A refused claim leaves the run `requested` |
| `test_a_workflow_without_agents_needs_no_window` | Approval-only workflows start as before |
| `test_a_step_is_planned_and_executed_through_its_assignments` | Delivery, redelivery, resubmission, wrong phase and tokens |
| `test_the_next_step_of_another_harness_is_a_handoff` | Handoff both ways, and an `error` result |
| `test_only_the_owner_in_the_claimed_window_takes_steps` | Wrong user, window, run and order are refused |
| `test_asking_for_a_step_again_creates_one_assignment` | No second assignment after a replay |
| `test_a_cancelled_run_takes_its_assignments_with_it` | Cancel, and a late result |
| `test_a_result_that_did_not_reach_the_run_is_sent_again` | Recovery after a crash, once |
| `test_a_step_fails_when_its_window_is_gone_for_too_long` | The 10 minute rule, from the later time |
| `test_windows_that_are_long_gone_are_forgotten` | Cleanup after a day |

Changed:

| File | What changed |
|---|---|
| `test_run_routes.py` | The new routes refuse callers without the token, and bad bodies |
| `test_run_routes_db.py` | One run driven only through the harness routes; its setup now opens a window |
| `live_runs.py` | The test project opens a window |
| `runs.db.test.ts` | Gateway routes, who may use them, and answers passed through |
| `runs.test.ts` | The new schemas |
| `migrate.db.test.ts` | `harness_windows` added to the expected tables |

Rerun from `v2/` with Postgres running and `DATABASE_URL` set: `npm test`, `npm run test:db`, and `uv run pytest` in
`services/orchestrator`.

## Known limitations and follow-ups

- **Starting a run with agent steps now needs an open window.** Until the extension (#44) sends heartbeats, only direct
  API calls can provide one.
- **#44:** heartbeat, poll for steps, and end the turn on `handoff`.
- **#70:** show `missing_harnesses` in the web app.
- **#32:** gates still fail the run until there is an evaluator.
- A result is limited by the gateway's 1 MB body limit, also where the schema would allow more, for example 2,000 long
  file names.
- The harness events such as `harness.opened` are not written yet.
- The legacy code the issue names is not in the repository, so the protocol was designed from the issue and the spec.
