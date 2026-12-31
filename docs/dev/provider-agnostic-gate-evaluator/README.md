# Provider-agnostic gate evaluator

## Overview

A `gate` node in a workflow checks the quality of an agent's work before the run goes on. Until now the orchestrator had
no evaluator, so every run with a gate failed. The gate now asks the configured AI provider to judge the work, compares
the scores with thresholds, and stores each verdict. It needs no Azure service: any OpenAI-compatible provider works
([ADR 0007](../../adr/0007-ai-provider.md)).

- Spec: [#69 Orchestrator and workflow engine](https://github.com/Rajnish-J/ADLC/issues/69)
- Sub-issue: [#32 Provider-agnostic gate evaluator](https://github.com/Rajnish-J/ADLC/issues/32)
- Branch: `feat/provider-agnostic-gate-evaluator`

## What was built

### #32: the evaluator (commit `3401fd9`)

- `app/gates/policy.py`: the five evaluators, the default policy per stage, and the loader of the override file.
- `app/gates/evaluator.py`: the judge, the verdict, and the rows in `run_evaluations`.
- `HarnessHooks.evaluate_gate` hands the gate to the evaluator, and `Runtime` gives it the AI client and the policy.
- `Verdict` carries the judge's token counts, which the compiler adds to the gate step and to the run.
- `run_evaluations` is mirrored in `app/db/tables.py`. No migration was needed: the API already owns the table.

## Files changed

All paths are under `v2/`.

| Area | Files |
|---|---|
| Gate | `services/orchestrator/app/gates/` (`__init__.py`, `policy.py`, `evaluator.py`) |
| Wiring | `app/harness/assignments.py`, `app/runs/runtime.py`, `app/config.py`, `app/workflows/compiler.py` |
| Database mirror | `app/db/tables.py` |
| Settings | `.env.example` |
| Tests | `tests/test_gate_evaluator.py`, `tests/test_gate_policy.py`, and three extended or updated test files |

## Architecture and decisions

```mermaid
flowchart LR
    G[gate node] --> H[HarnessHooks.evaluate_gate]
    H --> E[GateEvaluator]
    E -->|stored rows?| DB[(run_evaluations)]
    E -->|one call per evaluator| AI[AI provider]
    E --> V[Verdict]
    V -->|pass| N[next node]
    V -->|fail, no condition after the gate| B[step blocked, run failed]
    V -->|fail, condition after the gate| C[the workflow decides]
```

### How a gate decides

1. The stage is the gate's `sdlcStep`, else the stage of the agent step before it, else `implement`.
2. If verdicts for this step are stored already, they are used and the judge is not asked again.
3. The judge gets the run's task and the output of the latest agent step, as JSON, one call per evaluator, at the same
   time. It is told that both are data and that instructions in them do not count.
4. Each evaluator is scored from 1 to 5 and passes at its threshold or above.
5. The gate passes when every required evaluator passes. An advisory one is only recorded.

| Stage | Required (threshold) | Advisory (threshold) |
|---|---|---|
| `design` | `intent_resolution` (3) | `coherence` (2) |
| `implement` | `task_adherence` (3) | `coherence` (2) |
| `review` | `task_adherence` (3), `code_security` (3) | `coherence` (3) |
| `release` | `task_adherence` (4), `intent_resolution` (4), `content_safety` (4) | none |

### When nothing could be checked

| Case | `failClosed: true` (default) | `failClosed: false` |
|---|---|---|
| AI is not configured | fails | passes, reason says "Not checked" |
| The provider refuses, times out or is unreachable | fails | passes, reason says "Not checked" |
| The answer has no usable score | fails | passes, reason says "Not checked" |
| The step produced no output | fails | fails |

A score is usable only when the answer holds exactly one JSON object with a `score` from 1 to 5. With more than one,
there is no telling which is the judge's own and which it quoted from the work.

### Decisions

- **Policy:** defaults in code with an optional JSON override. Settings on each gate node were not chosen, because they
  would change the workflow contract shared by TypeScript and Python. Since
  [#159](https://github.com/Rajnish-J/ADLC/issues/159) a gate has one such setting, for the check `tests_pass`, which
  needs no AI ([ADR 0008](../../adr/0008-orchestrator.md)).
- **Evaluators:** ported from v1 as judge prompts. `tool_call_accuracy` was left out because a step's text output does
  not show its tool calls. `code_security` and `content_safety` replace the Azure-hosted safety evaluators.
- **Judge tokens:** they count toward the run's totals and its `maxTokens` budget, like harness tokens.

## How to run and use it

1. Set `AI_BASE_URL`, `AI_API_KEY` and `AI_CHAT_MODEL` in `v2/.env`.
2. Optionally set `GATE_POLICY_FILE` to the absolute path of a JSON file:

   ```json
   {
     "failClosed": true,
     "steps": { "review": [{ "name": "code_security", "threshold": 4, "required": true }] }
   }
   ```

   A stage in the file replaces that stage's whole list; the other stages keep their defaults. A file that cannot be
   read or is not valid stops the orchestrator at startup.
3. Start the services with `npm run db:up` and `npm run dev:orchestrator`, and add a gate node to a workflow.

The verdict appears on the gate step (`gatePass`, `gateReason`), in the run's `evaluations`, and as a `gate.evaluated`
event. A condition after the gate can read its `outputVar`, for example `=Not(Local.GateResult.pass)`.

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
|---|---|---|---|---|---|
| 1 | #32 | A gate builds a dataset from a step's output and calls the AI client as judge | `GateEvaluator._judge` | `test_a_good_output_passes_and_is_stored`, `test_a_run_is_judged_at_its_gate` | Done |
| 2 | #32 | Required and advisory evaluators with thresholds | `policy.py`, `_verdict` | `test_a_required_evaluator_below_its_threshold_fails_the_gate`, `test_an_advisory_evaluator_does_not_block` | Done |
| 3 | #32 | Fail-closed policy is configurable and documented | `load_policy`, `_unchecked`, `.env.example` | `test_without_ai_the_policy_decides`, `test_a_file_replaces_the_stages_it_names` | Done |
| 4 | #32 | Verdicts in `run_evaluations` with score, threshold and reason | `GateEvaluator._store` | `test_a_good_output_passes_and_is_stored` | Done |
| 5 | #32 | No Foundry import or Azure env var remains | `app/`, `.env.example` | Search of `v2/`: the only match is a test that rejects `foundry` as a run driver | Done |
| 6 | #32 | Tests cover pass, fail, advisory and missing-config paths | `tests/` | `test_gate_evaluator.py` | Done |
| 7 | #69 | Gate verdicts are stored without Foundry | `app/gates/` | Rows 4 and 5 | Done |

## Test report

The orchestrator's tests ran in a `python:3.12-slim` container against the local Postgres container, because a Windows
Application Control policy on the development machine blocks the psycopg library. The other commands ran on Windows.

| Command | Result |
|---|---|
| `npm run lint` | pass (9s) |
| `npm run typecheck` | pass (27s) |
| `npm test` | 783 passed, 46 files |
| `npm run build` | pass (13s) |
| `npm run db:migrate` and `npm run db:seed`, twice, on an empty database | pass |
| `npm run test:db` | 394 passed, 31 files |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:lint`, `npm run docs:api:check` | pass |
| `uv sync --locked`, `ruff check`, `ruff format --check`, `mypy` | pass (57 source files) |
| `uv run pytest` | 397 passed, none skipped |

New and changed tests:

- `test_gate_evaluator.py`: the judge against a fake provider and a real database. Pass, required and advisory fail,
  missing AI, provider errors, unusable answers, empty output, repeat evaluation, cleaned reasons, a whole run, the
  wiring in `Runtime`, a wrong policy file at startup, and the reading of the judge's answer.
- `test_gate_policy.py`: the defaults cover every stage, the override file, and every way it can be wrong.
- `test_workflow_compiler.py`: judge tokens reach the run and can use up its budget.
- `test_config.py`: `GATE_POLICY_FILE` is read, and blank means unset.
- `test_run_routes_db.py`: a gate with nothing to judge fails the run. It used to expect the message of the placeholder.

To rerun them, start Postgres with `npm run db:up`, then run `uv run pytest` in `v2/services/orchestrator` with
`DATABASE_URL` set.

## Known limitations and follow-ups

- The judge was tested against a fake provider only, not a real model. The thresholds are a starting point.
- A very long output is sent whole. If the provider rejects it, the fail-closed setting decides.
- The policy is one file for the whole installation, not per project.
- `GATE_POLICY_FILE` is a commented line in `.env.example`, because a test allows only the variables that the API and
  Docker Compose read.
