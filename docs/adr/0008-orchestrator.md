# 0008: Python orchestrator on LangGraph with Postgres checkpoints

**Status:** proposed, 2026-12-22 ([#47](https://github.com/Rajnish-J/ADLC/issues/47)). Accepted when the service
skeleton ([#27](https://github.com/Rajnish-J/ADLC/issues/27)) and the run lifecycle
([#29](https://github.com/Rajnish-J/ADLC/issues/29)) ship, using the checkpoint findings of
[#50](https://github.com/Rajnish-J/ADLC/issues/50). Spec [#69](https://github.com/Rajnish-J/ADLC/issues/69).

## Context

A workflow run takes a story through plan, approval, implementation, review and a pull request. A run can wait for
hours on a person's approval or on a VS Code harness to pick up a step, and it must survive restarts and deploys while
it waits. Every step must be recorded and governed by the caller's permissions.

v1 first ran whole workflows inside the VS Code extension, compiled to LangGraph.js
([v1 ADR 0003](../legacy-v1/adr/0003-langgraph-orchestration-engine.md)). A run therefore lived only as long as the
editor window. Its gates depended on one vendor's hosted evaluation service. [v1 ADR
0004](../legacy-v1/adr/0004-python-orchestrator-service.md) then moved governed runs to a Python LangGraph service, with
each step handed to a harness. v2 keeps that direction and rebuilds it without the vendor dependency.

## Decision

- **A separate Python 3.12 service** (`v2/services/orchestrator`): FastAPI, SQLAlchemy Core and psycopg, managed with
  uv. Workflow logic runs only on the server, never in the editor.
- **Only the API gateway calls it.** Every call carries the shared `ORCHESTRATOR_TOKEN` (required by both services,
  [ADR 0005](0005-environment-loading.md)). Clients never reach the orchestrator directly, so RBAC and audit stay in
  the gateway.
- **Workflows compile to LangGraph graphs.** A workflow spec (the zod schema in `@adlc/contracts`, mirrored by Pydantic
  models) is validated, then compiled to a `StateGraph` with conditional edges and native cycles. Agent nodes expand to
  request, approve and execute steps, with side-effect-free replay.
- **Durable runs.** `AsyncPostgresSaver` checkpoints into the `orchestrator` schema in the same Postgres, on its own
  connection pool, with `durability="sync"` and `thread_id` set to the run ID. The orchestrator creates its checkpoint
  tables at startup under an advisory lock. Drizzle owns every other table, including the empty `orchestrator` schema.
  A restart resumes paused runs, and a sweeper recovers runs whose process died mid-step. A terminal state deletes the
  checkpoints. The history stays in `runs`, `run_steps` and `run_events`.
- **Schema parity.** The Python table mirror is tested against the Drizzle schema, so the two languages cannot drift.
- **Harness protocol.** Steps may pin a VS Code harness. A run starts only if one online window has every required
  harness; otherwise the API returns 409.
- **Gates use the AI client** from [ADR 0007](0007-ai-provider.md) as judge, and store verdicts in `run_evaluations`.

## Consequences

- Runs survive orchestrator restarts and deploys. No vendor runtime is needed: only Postgres and the service.
- Two languages in one product. Shared fixtures, such as `v2/tests/env-cases.json` today and spec fixtures later, plus
  the parity test, keep TypeScript and Python aligned.
- LangGraph owns the shape of its checkpoint tables. Upgrading LangGraph means checking its migration notes, not ours.
- Running more than one orchestrator replica needs lease columns on `runs`. #50 describes them; they are added only
  when scaling needs them.

## Alternatives considered

- **Run workflows in the TypeScript API.** One language, but no mature durable-graph engine with checkpointing and
  cycles. We would have to build one.
- **A general workflow engine** (such as Temporal). Strong durability, but another stateful system to run and operate,
  and agent steps would not be native graph nodes.
- **Keep running workflows in the extension.** This is what v1 did first. A run cannot outlive the editor window, and
  people cannot approve from the web.
- **A vendor's hosted agent runtime.** v1 explored it for gates. Ruled out by the cloud-agnostic rule.
