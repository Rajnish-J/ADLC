# Quality, benchmarks and governance

## Overview

Teams choose between coding agents by feeling, and a rule such as "never touch the migrations" is a sentence that an agent
may ignore. This feature gives numbers from the project's own runs, a fair comparison, and rules that a run cannot get past.
It fills the page **Quality** in every project.

- Spec: [#178](https://github.com/Rajnish-J/ADLC/issues/178)
- Branch: `feat/quality-governance`
- Decisions: [ADR 0013](../../adr/0013-quality-measures-and-policies.md). It defines each measure, says what a rule promises
  and what it cannot
- For people who use it: [compare coding agents](../../USAGE.md#compare-coding-agents) and
  [set rules](../../USAGE.md#set-rules-for-runs)

## Where things are

| Part | Code |
| --- | --- |
| Tables | `apps/api/migrations/0025_quality.sql` to `0028`, `apps/api/src/db/schema.ts`, `app/db/tables.py` |
| Contracts | `packages/contracts/src/quality.ts` and `policies.ts` |
| Scorecards | `apps/api/src/quality/`: `facts.ts` reads the runs, `measures.ts` has one definition for each measure |
| Benchmarks | `apps/api/src/quality/`: `benchmarks.ts` keeps the queue, `compare.ts` says what can be concluded |
| Running a benchmark | `apps/extension/src/benchmarks/` |
| Checking the rules | `services/orchestrator/app/policies/`, called by `app/workflows/compiler.py` |
| Looking for secrets, packages and risky changes | `apps/extension/src/security/` |
| Trying rules on earlier runs, and the list of problems | `apps/api/src/policies/` |
| Pages | `apps/web/src/app/(app)/projects/[key]/quality/` |

## How a rule holds

```mermaid
sequenceDiagram
  participant G as Coding agent
  participant W as VS Code window
  participant O as Orchestrator
  participant P as Lead
  G->>W: Wants to change a protected file
  W-->>G: Refused, with the reason (Claude Code only)
  G->>W: Hands in the step
  W->>W: What changed, as git says, and what is in it
  W->>O: Result, with these facts
  O->>O: Checks every rule of the project and the person
  alt A rule blocks
    O-->>W: The run stops, and says which rule and why
  else A rule asks a person
    O->>P: Waits for a decision
    P-->>O: Approves or rejects
  else
    O-->>W: Next step
  end
```

- **The last step hands on nothing** before its rules are checked. What has to be true at the end is checked once more, before
  the run completes.
- **Missing facts count as a broken rule.** A window that cannot send them is refused at the start of the run.
- **Paths are matched the same way** in Python and TypeScript. `v2/tests/policy-cases.json` is run against both.

## How a number is made

- `facts.ts` reads what happened in each run, and `measures.ts` turns it into a value or into "says nothing about it".
- A number is a `value`, `too_few` or `not_reported`. So zero and missing cannot be mixed up on the way to the page.
- Runs of benchmarks have the purpose `benchmark` and are in no list, number or history of the project.

## One story through every feature

`e2e/story.spec.ts` ties the four features together, with the real API and the real orchestrator, and a window and a coding
agent that are played. [SMOKE_TEST](../../SMOKE_TEST.md#a-story-through-every-feature) says what it does, and has the script
for a real coding agent.

The fake AI provider of the browser tests (`e2e/fakeAi.ts`) now also answers the orchestrator, which asks for the cause of a
failure. It is asked only for projects whose owner allows it, so the other tests stay without AI.

## What was tested, and what was not

| What | How |
| --- | --- |
| Measures, conclusions, rules, the preview, the security checks, the pages | Unit tests, without a database |
| The workflow with rules that stop, ask and note | Tests of the orchestrator, without a database |
| A benchmark with a fake agent, and that a try cannot see the solution | Tests of the extension with real git repositories. Five tasks, two setups and three tries were run once with a temporary test, also stopped and continued |
| The pages in a browser, on a large and a small screen | By hand, with an API that was stood in for |
| Tables, permissions, and 10,000 runs in less than a second | Database tests (`*.db.test.ts`), here on 2026-12-30 and in CI |
| `e2e/story.spec.ts`, `quality.spec.ts` and `governance.spec.ts` | Here on 2026-12-30 and in CI |
| Claude Code and another agent at a protected folder, and a real benchmark | **Not tried yet.** The script is in [SMOKE_TEST](../../SMOKE_TEST.md#script-every-feature) |
