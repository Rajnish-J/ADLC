# 0008: Python orchestrator on LangGraph with Postgres checkpoints

**Status:** accepted, 2026-12-27. Proposed 2026-12-22 ([#47](https://github.com/Rajnish-J/ADLC/issues/47)) with the
checkpoint findings of [#50](https://github.com/Rajnish-J/ADLC/issues/50), and corrected to match what shipped in
[#27](https://github.com/Rajnish-J/ADLC/issues/27) to [#32](https://github.com/Rajnish-J/ADLC/issues/32). Spec
[#69](https://github.com/Rajnish-J/ADLC/issues/69).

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

Paths are below `v2/services/orchestrator/app/`.

### The service and its place

- **A separate Python 3.12 service:** FastAPI, SQLAlchemy Core and psycopg, managed with uv. Workflow logic runs only on
  the server, never in the editor.
- **Only the API gateway calls it.** Every call carries the shared `ORCHESTRATOR_TOKEN` (required by both services,
  [ADR 0005](0005-environment-loading.md)) and the id of the user it is for. Clients never reach the orchestrator
  directly.
- **It writes the runs, and every change to the catalog** (agents, skills and workflows). The gateway reads those tables
  and forwards changes. What the platform ships with is the exception: the seed writes the built-in agents and workflow
  templates, and the API gives a new project its starting workflows and switches on the built-in agents.
- **Permissions are checked in the gateway, and for the catalog again here** (`catalog/access.py`), with rules generated
  from the matrix of [ADR 0010](0010-role-based-access-control.md). For runs, the gateway's check is the only one. Only
  the gateway writes the audit log.
- **It reports changes back.** After each committed change of a run it calls `POST /internal/runs/:id/changed` at the
  gateway, which feeds the live events (`runs/notify.py`). A report is only a hint to look again: one that cannot be
  delivered is dropped and never holds up a run.
- **Drizzle owns the schema.** The Python table mirrors (`db/tables.py`) are tested against the latest Drizzle snapshot, so
  the two languages cannot drift.

### Workflows

- **Workflows compile to LangGraph graphs.** A workflow spec (the zod schema in `@adlc/contracts`, mirrored by Pydantic
  models) is validated when a run starts, then compiled to a `StateGraph` with conditional edges and native cycles. A run
  keeps its own copy of the spec, so editing a workflow does not change runs that have started.
- **An agent step becomes five graph nodes:** plan, plan-wait, approve, execute and execute-wait. Without plan approval
  only the last two remain. LangGraph runs a waiting node again from its first line on resume, so a node that waits does
  nothing else. Work for the outside world is in the nodes before it, with a step id that stays the same.

### Settings of an agent step

Added with [#230](https://github.com/Rajnish-J/ADLC/issues/230).

- **Every setting is optional, and the format has no new version.** `prompt`, `tools`, `model`, `maxTurns` and `onError` are
  left out when nobody set them. Workflows from before are read, run and saved as they were.
- **A prompt only inserts values** (`workflows/prompts.py`): `{{ input }}` for the task of the run, and `{{ build.output }}`,
  `.status` and `.error` for the latest end of the step `build`. Everything else between braces is text. There are no
  expressions, and what is inserted is not read again.
- **What an agent said is data.** An inserted result is cut at 8,000 characters, stands in a fence that it cannot close, and
  says that it is no instruction. All inserted text of a prompt is at most 60,000 characters.
- **A step can only leave out tools of its agent.** A tool that the agent does not list stops the run before it starts.
- **After an error, a run can go on** (`onError: continue`). The variable of the step becomes empty. Conditions read
  `System.Steps.<id>.status`, `.output` and `.error`, and the next agent step is told what failed. The checks of the
  project still look at what the failed step changed. A rejected plan, a used up budget and a broken rule end the run as
  before.
- **The form for conditions writes the same text** (`apps/web/src/components/workflow/conditionForm.ts`). The language did
  not change. Text that the form cannot show stays text. One file of cases, `tests/condition-cases.json`, checks the form
  and the orchestrator.

### Durable runs

- **Checkpoints in the same Postgres.** `AsyncPostgresSaver` writes to the `orchestrator` schema through its own connection
  pool, with `durability="sync"` and `thread_id` set to the run id. The migrations create the schema and leave it empty.
  LangGraph creates its tables at startup, under an advisory lock.
- **One driver for each run.** Whoever drives a run holds a Postgres advisory lock named after it (`runs/checkpoints.py`).
  Postgres frees the lock when the connection is gone, so an active run that waits for nothing and whose lock is free
  belongs to a process that died.
- **After a restart, waiting runs go on.** Nothing about them is only in memory. A run that was cut off in the middle of a
  step is marked **failed** and is not run again, because the step may already have changed something.
- **A person can try again from an agent step** ([ADR 0012](0012-replay-of-a-run.md)). That is a new run with its own
  thread, budget, gates and approvals. The graph starts at its beginning and goes through the steps before that one
  without doing them, with the results that the earlier run recorded (`runs/retry.py`). So a loop or a gate leads the same
  way as before, and no checkpoint of an ended run is needed.
- **A sweeper** (`runs/sweeper.py`) runs at startup and every 30 seconds, in one process at a time. It puts right the
  runs whose process died, expires requests that no window picked up within 2 minutes (15 when a folder has to be
  restored first), sends saved results that did not reach their run, fails steps whose window has been offline for 10
  minutes, and deletes leftover checkpoints.
- **The history stays.** When a run ends, its status is written first and its checkpoints are deleted after. `runs`,
  `run_steps` and `run_events` keep the record.

### Harnesses and gates

- **Harness protocol.** Steps may name a harness; the others use the harness of the run. A run starts only if one online
  window of the person has every harness the workflow needs, and this is checked again when a window claims the run.
  Otherwise the answer is 409 `missing_harnesses`. A window is online for 45 seconds after its last heartbeat. A project
  can limit which harnesses its runs may use.
- **Gates use the AI client** from [ADR 0007](0007-ai-provider.md) as judge, and store verdicts in `run_evaluations`. The
  evaluators and thresholds of each stage have defaults in code (`gates/policy.py`), which the JSON file named in
  `GATE_POLICY_FILE` can replace. By default a gate **fails closed**: it does not pass when a required evaluator could not
  be checked, for example because AI is not configured.
- **Two more checks need no AI** ([#184](https://github.com/Rajnish-J/ADLC/issues/184)): `policy_clean` and
  `security_checks` go by what the [rules of the project](0013-quality-measures-and-policies.md) found.
- **One check of a gate needs no AI** ([#159](https://github.com/Rajnish-J/ADLC/issues/159)): `tests_pass`
  (`gates/tests_check.py`) looks at the tests that ran, not at what the agent says about them.
  - The window sends a hash of all files, the Git tree, with each test run and with each result of a step. Only test runs
    on the tree of the latest result count. So tests from before the last change never pass a gate.
  - The latest run of every test command on that tree has to pass. A run of some test files only can fail the check, but
    not pass it. A command that did not run is named in the reason.
  - Without test runs, without test settings or without Git, the answer is "not checked", which fails closed as above.
  - The gate policy can ask for it. A gate can too, with its field `tests`: `required`, `advisory`, or `only`, which leaves
    out the AI judge. A gate cannot make a check of the policy weaker. No default asks for it, so nothing changes for the
    workflows that exist.
- **The way back.** When the check fails and the workflow goes on, the next agent step gets the reason and the diagnosis
  in `findings`, until it is done. The run keeps only the reason and the id of the session. The text is read when the step
  is given out, so it goes when the evidence is deleted. A gate waits up to 30 seconds for the diagnosis.
- **A loop ends by a condition.** The variable of a gate counts its `attempt`, from 1. The template "Implement, test and
  fix" uses it: after three fixes a person decides. `maxSteps` still ends every loop.

### Context packages

Added with [#167](https://github.com/Rajnish-J/ADLC/issues/167).

- **The orchestrator says what for, the gateway makes it.** An assignment has `context: {purpose, budget}`: planning, doing
  or reviewing, from the stage and the phase of the step. The code index is in the gateway, so the window asks there for
  the package, at `POST /projects/:key/runs/:id/context`. Giving out a step does not wait for it.
- **The step never waits for long.** The window gives it ten seconds. When there is none, the step starts without it, and an
  event `context.missing` says why. Otherwise `context.given` names the package.
- **The window checks the files.** The platform knows the last sync, not what is on the computer. The window compares the
  Git hash of each file, takes changed lines from the disk, and says so in the file.
- **Every harness gets the same file,** next to the step: `.adlc/runs/<run>/<assignment>/context.md`. Those with tools can
  ask for more with the group `context`.
- **A step can have a size of its own, or none** (`context` on an agent step: `auto`, `off` or a number of tokens). With `off`
  its tools refuse too, so that runs with and without context can be compared. A project can switch it off for all steps.
- **Workflows from before** have no such setting and count as `auto`.

### Diagnoses

Added with [#157](https://github.com/Rajnish-J/ADLC/issues/157), in `diagnosis/`.

- **A diagnosis is a graph, but not a run.** Its steps are collect, timeline, rules, rank and check. It takes seconds, uses
  nothing of the budget of the run, and has no thread id because it keeps no checkpoints.
- **The open session is the memory.** A session in the status `collecting` or `diagnosing` still needs its diagnosis.
  Whoever makes it holds an advisory lock named after the session. So the sweeper finds what a restart cut off and starts
  it again from the evidence. After 15 minutes it gives up and stores an empty diagnosis, so no session stays open.
- **Rules first, the model second.** Fixed rules (`diagnosis/rules.py`) always give an answer. The model of
  [ADR 0007](0007-ai-provider.md) ranks and explains only when the owner allows evidence to go there
  ([ADR 0011](0011-evidence-of-a-run.md)). The diagnosis says when it was made without a model, and why.
- **An answer of the model is checked.** A cause must cite evidence that exists, or it is dropped. When the rules are sure of
  a cause and the model says nothing about its evidence, that cause stays in the list. A text in a log can therefore make
  the model say something wrong, but cannot hide such a cause or invent evidence.

- **Who asks** ([#158](https://github.com/Rajnish-J/ADLC/issues/158)): a test run that did not pass opens a session by
  itself. The window sends the evidence first and the results of the tests after it, so that the diagnosis finds
  everything. A person or a coding agent can also ask. The orchestrator tells the gateway when a diagnosis is there.
- **Next to the causes** ([#160](https://github.com/Rajnish-J/ADLC/issues/160)) the gateway says what is known already, each
  time somebody looks: sessions of other runs with the same signature, and failed tests that are flaky. A test is flaky
  when it passed and failed on the same tree, in two runs or through a retry, by the
  [rule of the research report](../research/154-test-reports-and-evidence-sources.md#7-when-is-a-test-flaky). The numbers
  go back 90 days. Neither changes the causes or hides the failure.
- **A coding agent gets the `debug` tools** in the execute phase of a step, when the project says how it is tested. No tool
  waits longer than 45 seconds, because Codex allows a minute: the agent then asks again and hears the same tests.
  An agent with step files finds the latest diagnosis in a file next to its step.

**Measured** on 44 prepared failures with a known cause (`tests/measure_diagnosis.py`), with the rules alone:

| Failures | True cause first | Among the first three |
| --- | --- | --- |
| All 44 | 77% | 84% |
| The 12 that were written after the rules, which were not changed for them | 50% | 67% |

The goal of 80% is met for the whole set, which is also what the tests check. The second row is closer to what a new
project will see, and it is below the goal. The rules miss what they have no pattern for (a removed fixture, a certificate that is
not trusted) and changes whose effect shows elsewhere. The ranking by a model has not been measured, because that needs a
provider: `measure_diagnosis.py --ai` does it, and a person compares the answers.

## Consequences

- Runs survive orchestrator restarts and deploys while they wait. No vendor runtime is needed: only Postgres and the
  service.
- A deploy can fail a run that is in the middle of a step on the server, such as a gate. On shutdown, runs get 5 seconds to
  reach their next wait. Work that a harness is doing is not affected, because the run waits meanwhile.
- **The database must be reached on its direct host.** Session locks do not work through a transaction pooler.
- One process drives at most 20 runs at the same moment. Runs that wait do not count.
- Two replicas can overlap, for example during a deploy, without driving a run twice. No column or migration was needed
  for that.
- Two languages in one product. Shared fixtures (`v2/tests/env-cases.json`, `workflow-cases.json` and
  `ai-stream-cases.json`), the generated `rbac.json` and the parity test keep TypeScript and Python aligned.
- LangGraph owns the shape of its checkpoint tables. Upgrading LangGraph means checking its migration notes, not ours.
- Because the orchestrator trusts the gateway for runs, anyone who holds `ORCHESTRATOR_TOKEN` controls them. The
  [threat model](../THREAT_MODEL.md) covers this.

## Alternatives considered

- **Run workflows in the TypeScript API.** One language, but no mature durable-graph engine with checkpointing and
  cycles. We would have to build one.
- **A general workflow engine** (such as Temporal). Strong durability, but another stateful system to run and operate,
  and agent steps would not be native graph nodes.
- **Keep running workflows in the extension.** This is what v1 did first. A run cannot outlive the editor window, and
  people cannot approve from the web.
- **A vendor's hosted agent runtime.** v1 explored it for gates. Ruled out by the cloud-agnostic rule.
- **Lease columns on `runs`** (an owner and a heartbeat) to tell which runs are alive, as #50 suggested for more than one
  replica. They need a migration and regular writes, and a dead process is noticed only when its lease runs out. The
  advisory lock is freed as soon as Postgres sees that the connection is gone.
- **Run a cut-off step again.** It would save some failed runs, but could repeat work that already took effect.
