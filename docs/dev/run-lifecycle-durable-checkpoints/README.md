# Run lifecycle with durable checkpoints

## Overview

A run is one execution of a workflow. This work makes the orchestrator carry runs out: it takes a request from the
gateway, waits for people and harnesses with the state saved in Postgres, carries on after a restart, and cleans up
after a process that died. Before it, start, claim, cancel and approve answered 502, because the orchestrator only
served `/health`.

- Sub-issue: [#29 Run lifecycle with durable checkpoints](https://github.com/Rajnish-J/ADLC/issues/29)
- Parent spec: [#69 Orchestrator and workflow engine](https://github.com/Rajnish-J/ADLC/issues/69). This work covers
  **only #29**. Still open: harness protocol (#30), catalog ownership (#31) and the gate evaluator (#32).
- Branch: [`feat/run-lifecycle-durable-checkpoints`](https://github.com/Rajnish-J/ADLC/tree/feat/run-lifecycle-durable-checkpoints)
- Background: [the checkpoint research](../../research/50-langgraph-checkpointing-and-providers.md),
  [ADR 0008](../../adr/0008-orchestrator.md), [the compiler](../workflow-spec-compiler/README.md) and
  [the gateway's run routes](../runs-approvals-sse/README.md)

## What was built

### #29 Run lifecycle with durable checkpoints (`9e5a866`)

Everything new is in `v2/services/orchestrator/app/runs/`.

| Module | What it does |
|---|---|
| `routes.py` | `POST /runs`, and `/runs/{id}/claim`, `/cancel` and `/approval` |
| `runner.py` | Changes a run's status, drives its graph, and decides what a saved run is: waiting, over or cut off |
| `store.py` | The SQL: locked status changes, steps, events, tokens and story activity |
| `checkpoints.py` | LangGraph's Postgres saver, and a Postgres advisory lock per run |
| `sweeper.py` | The pass at startup and every 30 seconds |
| `runtime.py` | Starts and stops all of it, and retries until the database is there |
| `notify.py` | Tells the gateway that a run or a step changed |
| `task.py` | The text the first agent gets: story, criteria, task and prompt |
| `hooks.py` | Stand-ins for the harness protocol (#30) and the gate evaluator (#32) |

#### Transitions

| Action | Allowed when | Result |
|---|---|---|
| Request | The workflow is valid and its agents are enabled; the story is not done or blocked | `requested`, with a copy of the workflow |
| Claim | `requested`, at most 2 minutes old, and not meant for another window. The same window may repeat it | `running` |
| Approve or reject | `awaiting_approval` on exactly that step | The graph goes on, or the run fails |
| Cancel | Not ended | `cancelled`; unfinished steps are `skipped` |
| Expire | `requested` or `queued` for more than 2 minutes | `expired` |

Each change is committed before the route answers, because the gateway reads the run right after. The graph then runs
in the background.

| Refusal | Code |
|---|---|
| 409 | `invalid_workflow` (with the problems), `story_done`, `story_blocked`, `other_window`, `run_expired`, `run_ended`, `not_waiting` |
| 404 | `not_found` |
| 400 | `invalid_request` |
| 503 | `starting` (database not reached yet), `run_busy` (the run's lock is taken), `run_stopped` |

## Files changed

| Area | Files (under `v2/services/orchestrator/` unless a path says otherwise) |
|---|---|
| Runs | `app/runs/` (10 files, new) |
| Database | `app/db/tables.py` (mirrors of 9 more tables), `SCHEMA.md` |
| App | `app/main.py`, `app/security.py`, `app/errors.py`, `app/__main__.py` |
| Dependencies | `pyproject.toml`, `uv.lock` (`langgraph-checkpoint-postgres` 3.3.0, `psycopg-pool` 3.3.4) |
| Tests | `tests/conftest.py`, `live_runs.py`, `dying_run.py`, `test_runs_db.py`, `test_run_routes_db.py`, `test_run_routes.py` |
| CI | `.github/workflows/ci.yml` (Postgres for the Python job) |

25 files, +2,727 / −18 in the implementation commit. There is no database migration.

## Architecture and decisions

```mermaid
flowchart LR
  gateway[Gateway] -- start, claim, cancel, approval --> routes[routes.py]
  routes --> runner[runner.py]
  runner -- graph --> saver[(schema orchestrator<br/>checkpoints)]
  runner -- runs, steps, events --> tables[(schema public)]
  sweeper[sweeper.py] --> runner
  runner -- changed --> notify[notify.py]
  notify -- POST /internal/runs/ID/changed --> gateway
```

**Where the truth is.** While a run waits, its state is in the checkpoints. The run tables are the history. When a run
ends, the status is written first and the checkpoints are deleted after, so a crash in between leaves only rows for the
sweeper to delete.

**Who is alive.** Whoever drives a run holds an advisory lock named after it. Postgres frees the lock when the
connection is gone. So a run that says `running`, has no open wait and whose lock is free was cut off.

**Cut off.** A run is complete only when its latest checkpoint has no tasks left. LangGraph leaves finished tasks out of
`snapshot.next`, so an empty `next` also appears when a process stops after a node saved its result and before the
next checkpoint. That case fails the run.

**Events.** Saving compares the steps with what is stored and adds `step.started`, `plan.submitted`,
`approval.requested`, `approval.decided`, `gate.evaluated` and `step.completed` to `run_events`. Saving twice adds
nothing.

Decisions the author made:

| Question | Chosen |
|---|---|
| Agent steps before #30 | The run waits at its checkpoint and stays `running`. `Runner.resume_step()` is ready for #30. |
| Gates before #32 | Fail closed: the run fails with "could not be evaluated". |
| Unclaimed requests | Expire after 2 minutes. A wait for a person never expires. |
| The 5 minute time budget | Unchanged; #30 decides. |

Choices made in the plan the author approved:

- No lease columns and no migration: the advisory lock does the job, also while two replicas overlap during a deploy.
- A step that was cut off fails the run. It is not run again.
- RBAC stays in the gateway until #31.
- The service starts without a database and retries.
- `run_started` and `run_finished` appear in the story's activity.
- The mirrors of `workflows`, `agents` and `project_agents` came now instead of with #31, because a start needs them.

Added while building: on Windows, `python -m app` picks the selector event loop, which psycopg needs.

## How to run and use it

No new settings. `API_URL` (default `http://127.0.0.1:4000`) is now used for the change reports.

```bash
# from v2/
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev:api
npm run dev:orchestrator
```

The database user of the orchestrator needs `USAGE` and `CREATE` on the schema `orchestrator`. It creates the
checkpoint tables there at startup. In development it is the same user that ran the migrations.

People use the gateway's routes, described in [the gateway's run routes](../runs-approvals-sse/README.md).

The built-in workflows cannot finish yet: they reach an agent step (#30) or a gate (#32). A workflow of approvals,
conditions and variables runs to the end.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #29 | Request, claim, cancel, approve and reject transitions | `routes.py`, `runner.py` | `test_a_run_goes_from_request_to_completed`, `test_what_cannot_start`, `test_only_one_window_gets_a_run`, `test_a_rejection_ends_the_run`, `test_a_waiting_run_can_be_cancelled` | Done |
| 2 | #29 | `AsyncPostgresSaver` checkpoints in the `orchestrator` schema | `checkpoints.py` | `test_the_checkpoint_tables_are_in_their_own_schema` | Done |
| 3 | #29 | On restart, paused runs resume and mid-step deaths are marked failed once | `runner.py` (`look`, `recover`) | `test_a_waiting_run_survives_a_restart`, `test_a_run_whose_process_was_killed_fails_once`, `test_a_process_that_stops_between_two_steps_does_not_complete_the_run` | Done |
| 4 | #29 | A sweeper recovers orphaned runs and expires stale requests | `sweeper.py` | `test_a_request_expires_after_two_minutes`, `test_a_run_without_a_checkpoint_fails`, `test_one_bad_run_does_not_stop_the_sweep` | Done |
| 5 | #29 | Terminal state deletes checkpoints; history stays in run tables | `runner.py` (`_end`), `store.py` | `test_a_run_goes_from_request_to_completed`, `test_leftover_checkpoints_are_deleted` | Done |
| 6 | #29 | Tests cover resume, cancel and sweeper behavior | — | `test_runs_db.py` | Done |
| 7 | #69 | A run survives an orchestrator restart | as 3 | `test_the_gateway_takes_a_run_through_a_restart`, and the end-to-end check below | Done |
| 8 | #69 | Every node runs as a real LangGraph node | #28 | [the compiler](../workflow-spec-compiler/README.md#traceability) | Done (ticked earlier) |
| 9 | #69 | Per-step harness pinning works | — | — | Open (#30) |
| 10 | #69 | Gate verdicts are stored without Foundry | — | — | Open (#32) |

## Test report

Run on 2026-12-24 on a clean export of `9e5a866` in Linux containers: `uv:python3.12-bookworm-slim` and `node:24`, each
with its own `pgvector/pgvector:0.8.0-pg16`.

| Job | Command | Result |
|---|---|---|
| Python | `uv sync --locked` | pass, 23 s |
| Python | `uv run ruff check .` | pass, 1 s |
| Python | `uv run ruff format --check .` | pass, 49 files |
| Python | `uv run mypy` | pass, 48 files, 32 s |
| Python | `uv run pytest` | **319 passed**, 61 s (58 new) |
| JavaScript | `npm ci` | pass, 38 s |
| JavaScript | `npm run lint` | pass, 12 s |
| JavaScript | `npm run typecheck` | pass, 26 s |
| JavaScript | `npm test` | **779 passed, 1 skipped**, 46 files, 17 s |
| JavaScript | `npm run build` | pass, 24 s |
| JavaScript | `db:migrate` and `db:seed`, twice each | pass |
| JavaScript | `npm run test:db` | **392 passed**, 31 files, 80 s |
| JavaScript | `db:generate`, then no difference in `apps/api/migrations` | pass |
| Docs | `npm run docs:lint`, `npm run docs:api:check` | pass |
| Docs | `lychee --offline` | 0 errors |
| Image | `docker build` of the orchestrator | pass |

**End to end**, with the real gateway on the developer's machine, the built orchestrator image and a fresh database: a
run was started and claimed, reached an approval, survived a restart of the orchestrator, was approved, completed and
left no checkpoints. A second run was cancelled, and cancelling it again answered 409 `run_ended`.

### New tests

`test_runs_db.py` (27 tests, real Postgres):

| Test | What it proves |
|---|---|
| `test_a_run_goes_from_request_to_completed` | Statuses, steps, events, activity, reports and cleanup of one whole run |
| `test_what_cannot_start` | Blocked and done stories, unknown or disabled agents and foreign workflows are refused |
| `test_the_first_agent_gets_the_story_the_task_and_the_prompt` | The text of the first step |
| `test_only_one_window_gets_a_run` | Two windows cannot both claim; the same one may repeat |
| `test_a_request_expires_after_two_minutes` | Expiry by the sweeper and by a late claim |
| `test_a_rejection_ends_the_run` | A rejected step fails the run and keeps who decided |
| `test_a_decision_counts_once_and_only_for_its_step` | Stale, double and racing decisions are refused |
| `test_two_people_can_be_asked_at_the_same_time` | Parallel approvals are answered one at a time |
| `test_a_harness_step_waits_and_goes_on_with_its_result` | Plan, approval and execution through `resume_step` |
| `test_a_failure_ends_the_run_although_another_branch_waits` | No open question stays behind a failed run |
| `test_a_waiting_run_can_be_cancelled` | Cancel, its cleanup, and that a cancelled run stays so |
| `test_a_run_can_be_cancelled_while_it_is_driven` (2) | Also from another process |
| `test_a_waiting_run_survives_a_restart` | No step is repeated across restarts |
| `test_the_status_follows_the_checkpoints_after_a_restart` | A status that lags behind is corrected |
| `test_a_run_whose_process_was_killed_fails_once` (2) | A killed process, also beside a waiting branch and with two sweepers |
| `test_a_run_without_a_checkpoint_fails` | A run cut off before its first checkpoint |
| `test_an_unexpected_error_fails_the_run_without_its_details` | Errors do not leak into the run |
| `test_leftover_checkpoints_are_deleted` | Ended and deleted runs keep no checkpoints |
| `test_the_sweeper_leaves_the_runs_of_others_alone` | Extension runs and a held sweep lock are respected |
| `test_one_bad_run_does_not_stop_the_sweep` | One broken run does not block the others |
| `test_the_checkpoint_tables_are_in_their_own_schema` | Nothing in `public`; setup can run twice and in parallel |
| `test_a_lock_has_one_holder_and_is_freed` | The lock the recovery rests on |
| `test_more_runs_than_connections` | 30 runs at once finish |
| `test_a_process_that_stops_between_two_steps_does_not_complete_the_run` | The "cut off" rule |
| `test_a_join_that_waits_for_a_person_is_not_a_dead_run` | A waiting join is not mistaken for a dead one |

`test_run_routes_db.py` (4): a run through the routes and a restart with the reports in order; an unreachable gateway
does not hold up a run and an unchecked gate fails it; an agent step waits until cancelled; the service retries until
the database is ready and answers 503 until then.

`test_run_routes.py` (9): the four routes refuse callers without the token, and bad bodies get 400 in the shared
envelope.

`test_schema_parity.py` gained 18 cases, one per new mirror for columns and primary key.

Rerun from `v2/services/orchestrator`, with Postgres running:

```bash
DATABASE_URL=postgres://adlc:adlc_dev_password@127.0.0.1:5432/adlc uv run pytest
```

Without `DATABASE_URL` the database tests are skipped. The tests create their own databases and drop them.

## Known limitations and follow-ups

- **#30:** deliver steps to harnesses, answer 409 `missing_harnesses`, limit how long a harness may stay silent, and
  raise the 5 minute time budget before real agent work.
- **#30:** if the process dies right after a harness result is accepted, the run waits for it again. Keep the result
  and send it again. The same holds for an approval, which the person then gives again.
- **#31:** check permissions again in the orchestrator, including an agent's `minProjectRole`.
- **#32:** real gate verdicts.
- At most 20 runs can execute at once per orchestrator. Others wait up to 10 seconds, then get `run_busy`. Waiting runs
  do not count.
- The Windows event loop change and the CI change were not run on Windows or on GitHub before the pull request.
- [ADR 0008](../../adr/0008-orchestrator.md) is still "proposed". It names #27 and #29 as the condition to accept it.
