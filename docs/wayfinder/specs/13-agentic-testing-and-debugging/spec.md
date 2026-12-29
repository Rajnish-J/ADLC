---
issue: 153
title: "[Spec] Agentic testing and debugging"
url: https://github.com/Rajnish-J/ADLC/issues/153
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#149 [Common] Decide what evidence is captured, redacted and kept"
  - "#150 [Common] Evidence store and ingest endpoint"
  - "#151 [Common] Tool groups for coding agents in the extension"
  - "#152 [Common] Navigation and page frame for the new project pages"
blocking: []
---

# [Spec] Agentic testing and debugging

> Generated from GitHub issue [#153](https://github.com/Rajnish-J/ADLC/issues/153). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a developer who works with a coding agent, I want failed tests and errors explained with evidence so that the agent fixes the cause instead of guessing.

## Goal

When something fails in a run, collect what the tests, the browser, the network and the server logs say, connect it, and give the agent and the person one answer: what happened, in which order, and what most likely caused it.

**The problem today.** An agent runs the tests, reads "expected 200, got 500", and starts to change code. The real cause may be a missing environment variable or a database that does not answer. The facts exist, but in five places, and nobody puts them together.

## In scope

- running a project's own test commands from a run, with structured results
- collecting console errors, failed requests and server logs around a failure
- a diagnosis that connects them, as a LangGraph graph in the orchestrator
- likely causes in order, each with its evidence
- a gate that looks at real test results
- similar earlier failures and flaky tests
- a Debug page and tools for coding agents

## Out of scope

- a browser of our own; browser evidence comes from the project's Playwright tests
- running a project's code on the platform's servers
- changing code on its own; the diagnosis goes to the agent step that fixes it
- logs of deployed applications
- writing missing tests, beyond what the existing tester agent does

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### How it feels to use

1. A run reaches a test step. The extension runs the test commands of the project.
2. Two of 48 tests fail. The Debug page and VS Code show it within seconds.
3. The diagnosis appears:

```text
Checkout > retries a failed payment                              FAILED

What happened
  10:01:16.120  POST /api/payments/retry was sent
  10:01:46.131  server log: "timeout exceeded when trying to connect"
  10:01:46.140  POST /api/payments/retry answered 500
  10:01:46.310  test failed: expected status 200, got 500

Most likely cause (high confidence)
  The database pool has no free connection. retryPayment() opens a
  transaction and does not give the connection back when it throws.
  Evidence: log line 3, request 1, src/payments/retry.ts:41

Also possible (low confidence)
  The test database is not running.   Check: does /health answer?

Seen before
  DEMO-7, 3 weeks ago. Solved by releasing the client in "finally".
```

4. The agent gets the same answer through a tool and fixes line 41. The person can say whether the diagnosis was right.

### Debug sessions

A debug session is one investigation. It starts by itself when a test command of a run fails, or by hand on the Debug page or by the agent. It holds the test run, the evidence, the diagnosis and how it ended. It always belongs to a run.

### Where evidence comes from

| Source | How it is collected |
|---|---|
| Tests | The machine-readable report of Vitest, Jest, Playwright and pytest. JUnit XML for everything else |
| Browser console and network | The trace that Playwright writes for a failed test |
| Server log | The output of the dev server, when the extension started it, or a log file that the project names |
| Database | Whether the project's health check answers. No queries, and never a connection string |
| Changes | The files the run changed, from the evidence store |

The project says how to test itself in its settings: commands, report files, log files and a health address. The extension proposes values from `package.json` and `pyproject.toml`. A person confirms them before the first command runs.

### Diagnosis on LangGraph

A graph in `services/orchestrator/app/diagnosis/`, next to the gates:

`collect -> normalise -> build timeline -> connect -> match known failures -> rank causes -> check evidence -> report`

- Connecting works by rules first: same request id, same time window, same file in the stack trace.
- The model ranks and explains. It gets the evidence as numbered items and must cite the numbers. A cause that cites nothing real is dropped.
- Every cause has a confidence (high, medium, low) and a next check.
- Without AI, the timeline and the rule-based causes still appear, marked as "no AI analysis".

### Tools for coding agents

| Tool | What it does |
|---|---|
| `adlc_run_tests` | Runs a test command of the project, all of it or some files, and returns the results |
| `adlc_diagnose_failure` | Returns the diagnosis of the latest failure |
| `adlc_get_failure_timeline` | Returns the events around a failure |
| `adlc_get_evidence` | Returns one piece of evidence in full, for example a log |

Four tools, not one for each source: the point is a connected answer, not five more places to look.

### Linked with the workflow

- A gate can ask for **test evidence**: it passes only with a test run of the current changes. This check needs no AI.
- When it fails, the workflow can go back to the implementing step, which gets the diagnosis as part of its task. The run budget stops endless loops.
- A confirmed cause becomes a proposed memory item, so the next run knows it.

### The Debug page

`/projects/KEY/debug` lists sessions with their status, story, run and cause. A session shows the timeline, the causes with their evidence, similar failures and the way back to the run. A second view lists tests that are flaky.

### Who may do what

Every member sees sessions. Whoever may work on the run may start one and rate the diagnosis. Owners and leads change the test settings. Output and logs follow #149 [Common] Decide what evidence is captured, redacted and kept.

## Acceptance criteria

- [x] The page is there in every project, also in one that was just created.
- [x] A failing test in a run leads to a session without anyone asking for it.
- [x] The timeline connects a failed test with its request and its log line.
- [x] Every cause shown cites evidence that exists.
- [x] A gate refuses a step whose tests fail or did not run on the current changes.
- [x] The implementing step gets the diagnosis when the workflow goes back to it.
- [x] Without AI configured, results and timeline still work.
- [x] On a set of at least 20 prepared failures, the right cause is among the first three in 80% or more.

## Tasks

- [x] #154 [Debug] Research test reports and evidence sources
- [x] #155 [Debug] Debug sessions, test results and diagnoses schema
- [x] #156 [Debug] Test runner and evidence collectors in the extension
- [x] #157 [Debug] Diagnosis graph in the orchestrator
- [x] #158 [Debug] Debug endpoints and tools for coding agents
- [x] #159 [Debug] Test evidence at gates and the way back to the fixing step
- [x] #160 [Debug] Similar failures and flaky tests
- [x] #161 [Debug] Debug page

## Risks and open questions

- A wrong diagnosis that sounds sure is worse than none. Confidence, citations and the prepared failures are there for that.
- Test commands run on the developer's computer with their rights. They come from the project's settings, are shown before the first run and again when they change, and need a trusted folder.
- Evidence contains text from outside (logs, pages). It can hold instructions for the model. It is passed as data, and the diagnosis can only report, not act.
- "LangGraph platform" is read here as our own LangGraph orchestrator, not the hosted LangGraph service.


---
_Generated by [Claude Code](https://claude.ai/code)_
