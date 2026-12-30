---
issue: 170
title: "[Spec] Agent execution recorder and replay"
url: https://github.com/Rajnish-J/ADLC/issues/170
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

# [Spec] Agent execution recorder and replay

> Generated from GitHub issue [#170](https://github.com/Rajnish-J/ADLC/issues/170). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a developer or lead, I want to look back at everything an agent did in a run, step by step, so that I understand what went wrong and can try again from there.

## Goal

Record a run completely enough to answer "what happened, and when did it start to go wrong?", let people play it back and compare two runs, and start again from any step.

**The problem today.** The run page shows steps, plans and verdicts. Between "step started" and "step completed" can be 200 actions, and nothing of them is kept. When a run fails, only the last error is there.

## In scope

- recording tool calls, commands, file changes, tests, approvals and gate verdicts
- a timeline to play back, filter and search
- comparing two runs
- trying again from a step, as a new run
- a summary of a run, and mistakes that come back
- a Recordings page

## Out of scope

- a video of the screen
- what the model thought; most agents do not give it, and we do not guess it
- undoing effects outside the folder: databases, sent mail, deployed services
- recording work outside a run
- deploying again. "Redeploy" in the request is read as "replay"; deployments are part of #188 [Spec] Environment and infrastructure manager

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### How it feels to use

```text
Recording: Fix checkout, DEMO-12                     failed after 14 min

 Plan        ok      10:01  Plan submitted, approved by Asha
 Implement   ok      10:04  Edited src/auth/token.ts            +12 -3
                     10:05  npm test            2 failed, 46 passed
                     10:06  Edited src/auth/token.ts            +1 -9
                     10:07  npm test            48 passed
 Review      failed  10:15  Gate: the change removes the expiry check

 [ Play ]  [ Compare with... ]  [ Try again from Implement ]
```

At 10:06 the agent made the tests pass by removing nine lines. Nobody saw that in the summary. In the recording it is one click.

### What a recording is

A recording is the evidence of a run from the store in #148 [Spec] Common, in order. It is not a second copy. There is nothing to switch on for a single run: a run is recorded as the project's setting allows.

| | Claude Code | Copilot, Codex | Step-file agents |
|---|---|---|---|
| Steps, plans, approvals, gates | yes | yes | yes |
| Tool calls and commands | yes, by hooks | what they offer; to be checked | no |
| File changes | seen, for each edit | seen, from git at each step | seen, from git at each step |
| Tests run by the platform's tool | yes | yes | no |

Every recording says how complete it is, and why.

### Three kinds of replay

The word can promise too much, so the page keeps these apart:

1. **Play back** shows what happened. It runs nothing. It always works.
2. **Restore** puts the files of the folder back to how they were at a step, in a separate git worktree.
3. **Try again from here** starts a **new run** from a step, with the same workflow, story and restored files. The agent may do something else this time. Nothing outside the folder is reset, and the page says so before it starts.

A run that was cut off is still never continued by itself (ADR 0008).

### Comparing

Two runs of the same story or workflow, next to each other: where they went apart, which files differ, tests, time, attempts and verdicts.

### Tools for coding agents

| Tool | What it does |
|---|---|
| `adlc_get_run_history` | What was already tried in this run and in earlier runs of this story, in short |

An agent in a second attempt then knows what the first one did.

### Linked with the workflow

- The run page gets *Open the recording*, and each step opens its own part.
- *Try again from here* makes a normal governed run, with approvals and gates, linked to the first.
- #153 [Spec] Agentic testing and debugging opens a recording at the moment of the failure.
- #178 [Spec] Agent quality, benchmarking and governance counts from recordings, and its benchmarks use *Restore* for a clean start.

### The Recordings page

`/projects/KEY/recordings` lists runs with result, length, agent, attempts and completeness. Filters: story, agent, workflow, result, changed file, and "a command failed".

### Who may do what

Members see recordings as #149 [Common] Decide what evidence is captured, redacted and kept says. Whoever may start a run on the story may try again from a step.

## Acceptance criteria

- [ ] The page is there in every project, also in one that was just created.
- [ ] The order of tool calls, edits, tests and approvals in a recording is the order in which they happened.
- [ ] The run page shows what a run changed. Today that part is always empty.
- [ ] A recording says what its agent does not report.
- [ ] Two runs can be compared, and the page shows where they went apart.
- [ ] Trying again from a step starts a new, linked run with the files of that step.
- [ ] No recording holds a secret from the shared list of cases.
- [ ] A recording with 10,000 events opens in less than two seconds.

## Tasks

- [ ] #171 [Recorder] Prototype the timeline and the comparison
- [ ] #172 [Recorder] Capture tool calls, commands and file changes
- [ ] #173 [Recorder] Recording endpoints and comparison
- [ ] #174 [Recorder] Decide what replay promises
- [ ] #175 [Recorder] Restore a step and try again from it
- [ ] #176 [Recorder] Recordings page
- [ ] #177 [Recorder] Run summaries and mistakes that come back

## Risks and open questions

- People may feel watched. A recording is about a run, not about a person, and nothing outside runs is recorded.
- A new run from a step is not a repetition: models, time and services differ. The page never says "reproduce".
- Hooks slow the agent down when they are slow. They hand over the event and return at once.


---
_Generated by [Claude Code](https://claude.ai/code)_
