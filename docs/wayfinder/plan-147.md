---
issue: 147
title: "[Plan] Agent development intelligence: five features on top of v2"
url: https://github.com/Rajnish-J/ADLC/issues/147
state: open
labels: [wayfinder:map]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by: []
blocking: []
---

# [Plan] Agent development intelligence: five features on top of v2

> Generated from GitHub issue [#147](https://github.com/Rajnish-J/ADLC/issues/147). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Purpose

v2 can already hand a story to a coding agent and govern what happens next. This plan adds the layer that makes those coding agents **better at the work**: they get the right context, their work is tested and diagnosed, everything they did can be looked back at, and their quality can be measured and governed.

These are features of the existing ADLC application, not separate products. All of them connect to the same thing: a governed run of a workflow.

**Every project has them.** Each feature is a page inside a project, next to Stories, Workflow, Agents and Code. A project that exists already and a project that somebody creates tomorrow both have all of them, without installing anything or switching the feature on. No feature creates a project or needs one of its own. `KEY` in the addresses below is the key of whatever project is open.

## The five features

| Order | Feature | Spec | Its page | The question it answers |
|---|---|---|---|---|
| 1 | Agentic testing and debugging | #153 [Spec] Agentic testing and debugging | `/projects/KEY/debug` | Why did this fail? |
| 2 | Context engineering | #162 [Spec] Context engineering for coding agents | `/projects/KEY/context` | What does the agent need to know for this task? |
| 3 | Execution recorder and replay | #170 [Spec] Agent execution recorder and replay | `/projects/KEY/recordings` | What exactly did the agent do? |
| 4 | Agent quality, benchmarking and governance | #178 [Spec] Agent quality, benchmarking and governance | `/projects/KEY/quality` | How good is this agent, and did it stay inside the rules? |
| 5 | Environment and infrastructure manager (last, not a priority) | #188 [Spec] Environment and infrastructure manager | `/projects/KEY/environments` | Is the place where the agent works ready? |

What several of them need is built once, in #148 [Spec] Common.

## How they connect to the workflow

```mermaid
flowchart LR
  S[Story] --> R[Governed run]
  C[Context] -- "context package for each step" --> R
  N[Environments] -- "a ready place to work" --> R
  P[Governance policies] -- "what is allowed" --> R
  R -- "evidence" --> E[(Evidence of the run)]
  E --> D[Debug: diagnosis]
  E --> T[Recordings: timeline and replay]
  E --> Q[Quality: scorecards and benchmarks]
  D -- "diagnosis for the fixing step" --> R
  D -- "known causes" --> M[Memory]
  T -- "recurring mistakes" --> M
  M --> C
  Q -- "which agent to use" --> R
```

One example, from start to end:

1. A developer starts a run for the story *DEMO-12 Retry failed payments*.
2. **Context** gives the planning step the files, tests and decisions that matter for payments.
3. The agent implements the plan in VS Code. **Recordings** collects what it did, step by step.
4. The tests fail. **Debug** connects the failed test, the 500 answer and the database timeout in the log, and names the likely cause. The workflow sends that diagnosis back to the implementing agent.
5. The second attempt passes. The gate sees real test results, not only the agent's word.
6. **Governance** checks that no protected file was changed without approval.
7. **Quality** adds the run to the scorecard of the agent: passed, one rework, 24 minutes.

## What is already there and what is missing

| Already in v2 | Missing today |
|---|---|
| `run_events` with event types for tool calls, file changes and usage | Only step, plan, approval and gate events are ever written |
| `run_changes`, shown on the run page | Nothing writes it, so the page never shows changes |
| `run_feedback` table and contract | No endpoint and no control to give feedback |
| Claude Code hooks in the extension | They only count tools and collect file names; the rest is dropped on purpose |
| A copy of the linked repository in Postgres, with pgvector | No search by meaning, symbols or dependencies in the code |
| Quality gates with an AI judge | The judge reads the agent's text, not test results |
| Memory with hybrid search | Agents must think of searching it themselves |

## Rules for all five

- **The work happens on the developer's computer.** Commands and tests run there, through the VS Code extension, in a trusted folder. The platform stores evidence and thinks about it. It does not run a customer's code.
- **Evidence before opinion.** Whatever an AI model concludes names the evidence it used. Without AI configured, each feature still does the part that needs no model.
- **Secrets never leave.** #149 [Common] Decide what evidence is captured, redacted and kept settles what may be captured. No feature captures more before that is decided.
- **Ready in a new project.** Each page works from the first minute: it says what it is for and how to get the first data. The defaults are safe ones. Only extra capturing and sending code to an AI provider wait for the yes of the project's owner.
- **Say what is not known.** Coding agents report different things (Claude Code much, step-file agents little). Pages show "not reported", never a zero or a guess.
- **Same building blocks.** Contracts in `packages/contracts`, permissions in the RBAC matrix, schema owned by Drizzle, AI through the one OpenAI-compatible client, pages in the existing design system.

## Order of work

The blockers set the order. In short:

1. #148 [Spec] Common: decide what is captured, then build the evidence store, the tool groups and the navigation.
2. #153 [Spec] Agentic testing and debugging and #162 [Spec] Context engineering for coding agents can go on side by side.
3. #170 [Spec] Agent execution recorder and replay. Its capture task is needed early, by the others too.
4. #178 [Spec] Agent quality, benchmarking and governance, which measures what the first three produce, and ends with one test through everything.
5. #188 [Spec] Environment and infrastructure manager, after all of that.

`node docs/wayfinder/next.mjs` always shows what can start now.

## Questions for the owner

Each is a ticket that is worked out in conversation. Until then the specs name a proposal, not a decision.

- #149 [Common] Decide what evidence is captured, redacted and kept
- #174 [Recorder] Decide what replay promises
- #179 [Quality] Decide the measures, fair benchmarks and policy rules
- #190 [Env] Confirm the scope of the environment manager

## Not yet specified

- Using the tools of these features outside a run, for example in a plain Claude Code session.
- Reports across projects, for a whole organization.
- Telemetry from a deployed application (OpenTelemetry from staging or production) as evidence for a diagnosis.
- Budgets and cost, once coding agents report their tokens.
- Languages beyond the first ones that the code index supports.

## Out of scope

- An agent-native browser (idea 4). The owner ruled it out. Browser evidence comes from the Playwright tests a project already has.
- A standalone verification engine (idea 3) and an API contract testing platform (idea 6). They were not chosen. Test evidence at a gate and policy checks cover a small part of idea 3.
- A separate product, repository or sign-in for any of the five.


---
_Generated by [Claude Code](https://claude.ai/code)_
