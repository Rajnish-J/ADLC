---
issue: 178
title: "[Spec] Agent quality, benchmarking and governance"
url: https://github.com/Rajnish-J/ADLC/issues/178
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#150 [Common] Evidence store and ingest endpoint"
  - "#152 [Common] Navigation and page frame for the new project pages"
  - "#155 [Debug] Debug sessions, test results and diagnoses schema"
  - "#159 [Debug] Test evidence at gates and the way back to the fixing step"
  - "#160 [Debug] Similar failures and flaky tests"
  - "#161 [Debug] Debug page"
  - "#167 [Context] Context for the steps of a run, endpoints and tools"
  - "#168 [Context] Measure how good the context is"
  - "#169 [Context] Context page"
  - "#172 [Recorder] Capture tool calls, commands and file changes"
  - "#175 [Recorder] Restore a step and try again from it"
  - "#176 [Recorder] Recordings page"
  - "#177 [Recorder] Run summaries and mistakes that come back"
blocking: []
---

# [Spec] Agent quality, benchmarking and governance

> Generated from GitHub issue [#178](https://github.com/Rajnish-J/ADLC/issues/178). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a lead, I want to know how good our coding agents are on our own work, and to set rules they cannot quietly break, so that I can decide what to trust them with.

## Goal

Measure the quality of agents from real runs, compare agents fairly on fixed tasks, and check every run against the rules of the project.

**The problem today.** A team chooses between Claude Code, Codex and Copilot by feeling. Public benchmarks use other people's code. And the rules ("never touch the migrations without a review") are sentences in a file that the agent may or may not follow.

## In scope

- scorecards from real runs, for an agent, a coding agent (harness), a workflow and a model
- benchmarks: fixed tasks from the team's own repository, run several times
- comparing results, with an honest view on small numbers
- feedback of people on a run
- governance policies, checks and exceptions
- security checks on what a run changed
- a Quality page with a Governance part

## Out of scope

- ranking or judging people
- a public leaderboard
- training or tuning models
- replacing a code review or a security audit
- cost in money, until agents report their tokens. Today none does

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### How it feels to use

**Scorecard.** *Quality* shows the last 30 days:

| Coding agent | Runs | Finished at first try | Gates passed | Tests green at the end | Median time | Policy problems |
|---|---|---|---|---|---|---|
| Claude Code | 42 | 71% | 88% | 95% | 18 min | 1 |
| Codex | 11 | 64% (few runs) | 82% | 91% | 22 min | 0 |
| Cline | 3 | too few runs | | not reported | | 0 |

Every number opens the runs behind it.

**Benchmark.** A lead picks five solved stories as tasks, chooses two setups, and starts it. Each task runs three times for each setup, from the same commit. The result says which setup solved which task, and whether the difference is more than chance.

**Governance.** A run changes `v2/apps/api/migrations/`. The policy says: *needs an approval by a lead*. The run stops and waits, the lead sees which rule and which files, and decides.

### Measures

- **Result:** finished, finished at first try, cancelled, failed.
- **Checks:** gates passed, tests green at the end, tests removed or skipped.
- **Rework:** plans sent back, loops, trying again from a step.
- **Effort:** working time without waiting for people, tool calls, tokens where they are reported.
- **People:** thumbs up or down with a comment. The table for that exists, the button does not.
- **Rules:** policy problems by weight.

There is **no single score** that mixes everything. A number always comes with how many runs are behind it. Below a limit, the page says "too few runs".

### Benchmarks

- A **task** is a start commit, a text, and checks that decide whether it is solved: test commands and rules, and optionally an AI judge, shown apart.
- A **setup** is a coding agent, a workflow, a version of the agent's instructions and, where known, a model.
- A benchmark is made of normal governed runs, marked as such. They do not count in scorecards and do not change stories.
- It runs on a person's computer through the extension, each try in its own worktree. It shows before it starts how many runs it will make.
- Results show solved tasks, spread and time for each setup, and warn when a task or a setup changed between two benchmarks.

### Governance

A policy has a rule, where it applies, and what happens: **note**, **needs approval** or **block**.

| Rule | Example |
|---|---|
| Protected paths | Migrations and CI files need a lead's approval |
| Allowed agents | Only Claude Code and Copilot in this project. That setting exists and moves here |
| Required checks | Every release needs a review gate and green tests |
| Commands | No `git push --force`, no `rm -rf` outside the folder |
| Secrets | Nothing that looks like a secret in a change |
| Dependencies | A new package needs approval |
| Size | More than 40 changed files needs approval |

**Where a rule holds.** This is said openly for each rule and agent:

- **On the platform, always:** when a step is handed in. A run cannot go on or finish against a rule.
- **Before it happens, where the agent allows it:** Claude Code's hooks can refuse a tool call.
- **Otherwise after the fact:** the action happened on the developer's computer, and the platform stops the run.

An exception has a reason, a person, an end date, and an entry in the audit log. Blocking secrets has no exception for a whole project, only for one false alarm.

**Whose rules hold.** Three layers, and the stricter one always wins (*block*, then *needs approval*, then *note*):

1. **Everywhere:** secrets are blocked. Nobody can switch that off.
2. **Project:** set by the owner and the leads. They hold for every run in the project.
3. **Personal:** set by a person for their own runs. They can add a rule or make one stricter, never loosen one.

**Guidelines** are different from rules. They are text, such as "write the test first" or "use our own date helper", from the project and from the person. The agent gets them with every step and should follow them, but no program can check that. The page says this openly. Whatever has to hold is a rule.

### Linked with the workflow

- Policies are checked at each step that is handed in. Results are on the run page, next to the gate verdicts.
- *Needs approval* uses the approvals that exist.
- A gate can require the policy check, as `policy_clean`.
- In the start dialog of a run, the scorecard helps owners and leads to choose the coding agent. It is a hint, not a rule.
- Numbers come from #170 [Spec] Agent execution recorder and replay and #153 [Spec] Agentic testing and debugging. Benchmarks can compare a setup with and without #162 [Spec] Context engineering for coding agents.

### The Quality page

`/projects/KEY/quality` has **Scorecards**, **Benchmarks** and **Governance**, each with its own address.

### Who may do what

| | Owner | Lead | Developer | Viewer |
|---|---|---|---|---|
| See scorecards and benchmarks | yes | yes | no | no |
| Make and start benchmarks | yes | yes | no | no |
| See policies and problems | yes | yes | yes | yes |
| Change the policies and guidelines of the project | yes | yes | no | no |
| Set own rules and guidelines, for own runs | yes | yes | yes | no |
| Grant an exception | yes | yes | no | no |

## Acceptance criteria

- [ ] The page is there in every project, also in one that was just created.
- [ ] Every number on a scorecard opens the runs it was counted from.
- [ ] A value that an agent does not report is never shown as zero.
- [ ] A benchmark of five tasks, two setups and three tries runs to the end and can be stopped and continued.
- [ ] A change to a protected path stops the run until a lead decides.
- [ ] A personal rule makes the person's own runs stricter, never looser, and does not touch the runs of others.
- [ ] An agent gets the guidelines of the project and of the person with every step.
- [ ] The product says for each rule whether it prevents or only detects.
- [ ] Changes to policies and all exceptions are in the audit log.
- [ ] One story goes through all four features in an end-to-end test.

## Tasks

- [ ] #179 [Quality] Decide the measures, fair benchmarks and policy rules
- [ ] #180 [Quality] Benchmarks, policies and feedback schema
- [ ] #181 [Quality] Scorecards from real runs
- [ ] #182 [Quality] Benchmark runner
- [ ] #183 [Quality] Policies and where they are enforced
- [ ] #184 [Quality] Security checks on what a run changed
- [ ] #185 [Quality] Scorecards and Benchmarks pages
- [ ] #186 [Quality] Governance page
- [ ] #187 [Quality] One story through all the new features, end to end

## Risks and open questions

- Numbers from few runs lead to wrong choices. Limits and spread are part of the feature.
- What is measured gets optimised. Tests that were removed or skipped are always shown.
- Rules on a developer's computer can be avoided by its owner. The threat model says so already, and policies do not change it.
- Benchmarks use the person's own subscription of the coding agent. The number of runs is confirmed first.


---
_Generated by [Claude Code](https://claude.ai/code)_
