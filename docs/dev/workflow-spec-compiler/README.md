# Workflow spec models, validation and LangGraph compiler

## Overview

A workflow is stored as JSON: nodes, edges and a budget. This work teaches the Python orchestrator to read that JSON,
say what is wrong with it, and turn it into a LangGraph graph that can wait for harnesses and people and go on later.

- Sub-issue: [#28 Workflow spec models, validation and LangGraph compiler](https://github.com/Rajnish-J/ADLC/issues/28)
- Parent spec: [#69 Orchestrator and workflow engine](https://github.com/Rajnish-J/ADLC/issues/69). This work covers
  **only #28**. Still open: run lifecycle (#29), harness protocol (#30), catalog ownership (#31), gate evaluator (#32).
- Branch: [`feat/workflow-spec-compiler`](https://github.com/Rajnish-J/ADLC/tree/a9d18e97c8fe93824b84f72a58167764f3d37df8)

It is a library. No route, table or startup code uses it yet: #29 is the first caller.

## What was built

### #28 Workflow spec models, validation and LangGraph compiler (`cdd692b`)

Everything is in `v2/services/orchestrator/app/workflows/`.

| Module | What it does |
|---|---|
| `spec.py` | Pydantic models with the limits and defaults of the zod schemas. Strict: unknown settings and converted types are refused. |
| `conditions.py` | Parser and evaluator for predicates and for `set-variable` values that start with `=` |
| `graph.py` | Where each node leads, what can be reached, and where parallel branches meet |
| `validate.py` | `validate_workflow(spec, agents)`: every reason why a workflow cannot run |
| `state.py` | What a run remembers between steps, and the budget checks |
| `compiler.py` | `compile_workflow(...)`: the LangGraph graph |

#28 names `packages/core` as the home of the spec types. In v2 they are in `packages/contracts/src/workflowSpec.ts`, as
[ADR 0008](../../adr/0008-orchestrator.md) says, so the models follow that file.

**Conditions**

```text
=Local.Kind = "bug" And Not(Local.GateResult.pass)
```

- `=`, `<>`, `<`, `<=`, `>`, `>=`, `And`, `Or`, `Not(...)` and parentheses. `And` binds tighter than `Or`.
- Text in single or double quotes, numbers, `true`, `false` and variables. A leading `=` is optional in a predicate.
- `Local.GateResult.pass` is the field `pass` of the variable `Local.GateResult`. What is not set is blank.
- Text is compared as a number, or as true or false, when the other side is one. An agent's output is always text.
- No arithmetic, no other functions, and text is never run as code.

**Validation problems**

Each has a `code`, a message for the author of the workflow and, where there is one, the `node_id`.

| Code | Meaning |
|---|---|
| `duplicate_id`, `id_too_long` | Ids must be unique, and at most 190 characters (see Decisions) |
| `trigger_count`, `no_end` | Exactly one trigger, and an end that can be reached |
| `dangling_edge` | An edge from or to a node that does not exist |
| `bad_edge` | A repeated edge, an edge to the same node or into the trigger, or one out of an end or a goto |
| `bad_goto` | A goto to a missing node, to itself or to the trigger |
| `dead_end`, `unreachable` | A step that leads nowhere, or that nothing leads to |
| `bad_condition` | A predicate that is missing, not wanted or not readable, or a group without exactly one IF or with two ELSE |
| `condition_loop` | Conditions that lead to each other without a step between |
| `bad_variable`, `bad_value` | A variable name that no expression could use, or a value that cannot be read |
| `missing_agent`, `unknown_agent` | No agent chosen, or one that the project does not have |

The models refuse an unknown node kind before validation starts.

**The compiled graph**

| Node | Graph nodes |
|---|---|
| `trigger`, `end` | The start and the end of the graph |
| `condition` | Conditional edges |
| `agent` | `plan` → `plan-wait` → `approve` → `execute` → `execute-wait`, or only the last two when `requirePlanApproval` is false |
| `approval` | `ask` → `wait` |
| `gate`, `set-variable`, `goto` | `run` |
| A step where parallel branches meet | `join` → `merge`, before its own nodes |

What happens in a run:

- **Conditions.** The first one that holds is followed, in the order IF, ELSE_IF, ELSE. When none holds and there is no
  plain edge, the run fails with a message.
- **A no.** When a gate fails or a person rejects an approval step, the run goes on only if that node has an `outputVar`
  and a condition directly after it. Otherwise the run fails. A rejected agent plan always fails the run.
- **Budget.** `maxSteps`, `timeoutMs` and `maxTokens` stop the run. Waiting for a person is not working time. Waiting for
  a harness is.
- **Failure.** Once a run has failed, no branch starts anything new.

## Files changed

| Area | Files |
|---|---|
| Orchestrator | `app/workflows/` (7 files) |
| Python tests | `tests/test_workflow_spec.py`, `test_workflow_conditions.py`, `test_workflow_validate.py`, `test_workflow_compiler.py`, `workflow_specs.py` (helpers) |
| Shared fixtures | `v2/tests/workflow-cases.json` |
| TypeScript tests | `v2/packages/contracts/src/workflowSpec.test.ts` (cases added, none changed) |
| Dependencies | `pyproject.toml`, `uv.lock`: `langgraph>=1.3.6,<2` |

16 files, +5,339 / −1, of which 2,195 lines are fixtures and about 950 are the lock file.

## Architecture and decisions

```mermaid
flowchart LR
  json[Workflow JSON] --> models[spec.py]
  models --> validate[validate.py]
  validate -- problems --> author[Author of the workflow]
  models --> compiler[compiler.py]
  compiler --> graph[LangGraph graph]
  graph -- request_step --> harness[Harness, #30]
  graph -- evaluate_gate --> gate[Gate evaluator, #32]
  graph -- interrupt and resume --> runner[Run lifecycle, #29]
```

**Replay.** LangGraph runs a waiting node again from its first line when the run is resumed, and any node again after a
crash. So a waiting node only waits and writes down the answer. Work for the outside world is in the nodes before it
and in the gate. It goes through `RunHooks` with a step id that stays the same, so an implementation can tell a repeat.

**Joins.** LangGraph's `defer=True` holds a node back until nothing else runs, but then starts *all* deferred nodes at
once. With one join inside another, the outer step ran twice. So a join has two nodes: `join` is deferred, and `merge`
sends it back to waiting when an earlier join started in the same moment.

Decisions the author made during `/implement`:

| Decision | Chosen | Rejected |
|---|---|---|
| A failed gate or a rejected approval | Go on when the workflow handles it, otherwise fail | Always fail, as in v1, which makes fix loops impossible. Never fail, which lets a rejected merge carry on. |
| Condition language | A small strict grammar | The v1 evaluator: no `Not(...)`, and it reads text it does not understand as false |
| Parallel branches that meet | The step runs once | Plain LangGraph supersteps: a step after branches of different lengths runs once per branch |

Other choices, listed in the plan the author approved unless noted:

- Validation is for the start of a run, not for saving, so an unfinished workflow can still be saved.
- The rules about the whole graph exist only in Python. TypeScript checks shape.
- A gate without a stage uses that of the latest agent step, else `implement`.
- Ids over 190 characters are refused (added while building). A step id is the node id and a number, and
  `ApproveRunInputSchema` takes at most 200 characters.

## How to run and use it

```python
from app.workflows.compiler import compile_workflow
from app.workflows.spec import parse_spec
from app.workflows.state import initial_state
from app.workflows.validate import validate_workflow
from langgraph.types import Command

spec = parse_spec(row["spec"])                      # pydantic.ValidationError when the shape is wrong
problems = validate_workflow(spec, enabled_slugs)   # an empty list when it can run
graph = compile_workflow(spec, hooks, checkpointer, default_harness="copilot")

config = {"configurable": {"thread_id": run_id}}
await graph.ainvoke(initial_state("Fix the login", now), config, durability="sync")
snapshot = await graph.aget_state(config)           # snapshot.interrupts: what the run waits for
await graph.ainvoke(Command(resume={interrupt_id: answer}), config, durability="sync")
```

| Interrupt | Its value | Resume it with |
|---|---|---|
| `waitFor: "harness"`, phase `plan` | `stepId`, `nodeId`, `phase`, `harness` | `plan`, `tokensIn`, `tokensOut`, or `error` |
| `waitFor: "harness"`, phase `execute` | the same | `output`, `model`, `skillsUsed`, `changedFiles`, `toolCalls`, `tokensIn`, `tokensOut`, or `error` |
| `waitFor: "person"` | the fields of `PendingApprovalSchema` | an `ApprovalDecisionSchema` |

`hooks` is any object with the two methods of `RunHooks`. When the run is over, `state["failure"]` is None or the reason
why it failed, and `state["steps"]` holds the fields of `RunStepSchema` except `runId`.

To change the spec format, change `workflowSpec.ts`, `spec.py` and `workflow-cases.json` together.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #28 | Pydantic models match the workflow spec types | `spec.py` | `test_workflow_spec.py` and `workflowSpec.test.ts`: 52 shared cases, defaults included | Done |
| 2 | #28 | Validation rejects unknown nodes, dangling edges, bad conditions and missing agents | `spec.py` (unknown kinds), `validate.py`, `conditions.py` | `test_workflow_validate.py::test_problems`, `test_workflow_conditions.py::test_what_cannot_be_read`, the shared case "an unknown kind" | Done |
| 3 | #28 | Compiler emits a `StateGraph` with conditional edges and native cycles | `compiler.py` (`_go`, `_leave`) | `test_the_first_condition_that_holds_is_followed`, `test_a_failed_gate_can_loop_back_until_it_passes` | Done |
| 4 | #28 | Agent nodes expand to request/approve/execute with side-effect-free replay | `compiler.py` (`_agent`) | `test_an_agent_step_plans_waits_for_a_person_and_executes`, `test_a_restart_between_all_waits_repeats_no_work` | Done |
| 5 | #28 | Shared fixtures are used by TS and Python tests | `v2/tests/workflow-cases.json` | Read by `workflowSpec.test.ts` and `test_workflow_spec.py` | Done |
| 6 | #28 | Tests cover branching, loops and parallel branches | — | `test_workflow_compiler.py`, sections Branches, Loops and budgets, Parallel branches | Done |
| 7 | #69 | Every node runs as a real LangGraph node | `compiler.py`. Triggers, ends and conditions are the start, end and edges of the graph. | `test_every_step_is_a_node_of_the_graph` | Done |
| 8 | #69 | A run survives an orchestrator restart | The graph can be compiled again and resumed. Durable checkpoints are missing. | — | Open (#29) |
| 9 | #69 | Per-step harness pinning works | The step request names the pinned harness. Nothing delivers it yet. | — | Open (#30) |
| 10 | #69 | Gate verdicts are stored without Foundry | — | — | Open (#32) |

## Test report

Run at `cdd692b`. The Python checks ran in the `ghcr.io/astral-sh/uv:python3.12-bookworm-slim` image, the rest on Windows
with a `pgvector/pgvector:0.8.0-pg16` container.

| Job | Command | Result |
|---|---|---|
| Python | `uv sync --locked`, `ruff check`, `ruff format --check`, `mypy` | pass |
| Python | `uv run pytest` | **261 passed** (17 s), 204 of them new |
| JavaScript | `npm run lint`, `typecheck`, `build` | pass |
| JavaScript | `npm test` (the vitest part) | **780 passed** (19 s), 52 of them new |
| JavaScript | `db:migrate` and `db:seed`, twice | pass |
| JavaScript | `npm run test:db` (the vitest part) | **392 passed** (65 s) |
| JavaScript | `db:generate`, then no change in `apps/api/migrations` | pass |
| Docs | `docs:lint`, `docs:api:check` | pass |
| Image | `docker build`, then import the compiler in it | pass |

New tests:

| File | Tests | What they prove |
|---|---|---|
| `workflow-cases.json`, in both languages | 52 | Both sides accept the same 7 specs with the same defaults, and refuse the same 45 |
| `test_workflow_conditions.py` | 68 | Results of predicates and values, and 21 texts that are refused |
| `test_workflow_validate.py` | 42 | Each problem is found, workflows shaped like the built-in templates have none, and joins are where they should be |
| `test_workflow_compiler.py` | 42 | Whole runs: agent steps, gates, approvals, branches, loops, budgets, parallel branches, restarts and unusual ids |

The compiler tests were also run against copies with the deferral, the wait for earlier joins, and the stop after a
failure taken out. Each change made at least one test fail. They also pass with `LANGGRAPH_STRICT_MSGPACK=true`, which
the [checkpoint research](../../research/50-langgraph-checkpointing-and-providers.md) recommends for #29.

Rerun from `v2/services/orchestrator` with `uv run pytest tests/test_workflow_*.py`, and from `v2` with
`npx vitest run packages/contracts/src/workflowSpec.test.ts`. On the author's Windows machine, use Docker for the Python
tests: see [the orchestrator skeleton](../orchestrator-service-skeleton/README.md#test-report).

## Known limitations and follow-ups

- **Failure next to a waiting branch (#29).** When one parallel branch fails while another waits, the graph ends only
  after that wait is answered. A step that was already handed to a harness can stay `running` in the state. The run
  lifecycle has to cancel and close both.
- **Time budget (#29 or #30).** The default is 5 minutes of working time, and the work of a harness counts. That is
  probably too short for real agent runs.
- **Steps over the budget.** Branches that start together are checked together, so a run can go over `maxSteps` by the
  number of its parallel branches less one.
- **Joins wait for everything.** A join waits until no other branch runs, also one that does not lead to it.
- **Not called yet.** #29 or #31 should call `validate_workflow` and return its problems.
- **The workflows assistant** (`v2/apps/api/catalog/assistants/workflows.md`) does not describe the condition grammar yet.
- **Length of text.** Python counts characters and JavaScript counts UTF-16 units, so text with emoji close to a limit
  can pass in Python and not in TypeScript. The gateway checks first.
