---
issue: 75
title: "[Plan] v2 execution plan, specs and iterations"
url: https://github.com/Rajnish-J/ADLC/issues/75
state: open
labels: [wayfinder:map]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by: []
blocking: []
---

# [Plan] v2 execution plan, specs and iterations

> Generated from GitHub issue [#75](https://github.com/Rajnish-J/ADLC/issues/75). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Purpose

This is the execution plan for the v2 rebuild. It explains how the map, specs, tasks and project iterations fit together, and the order to work them.

## Hierarchy

- Map #1 is the index and the destination.
- The map has 11 specs (#64-#74) and this plan.
- Each spec's sub-issues are its delivery tasks.
- A task that fits no spec goes under one shared "[Spec] Common" issue, created when it is first needed.

## Spec index

| Spec | Issue | Opens when these close |
|---|---|---|
| Foundation and developer platform | #64 | open now |
| Data model and shared contracts | #65 | #4 |
| Authentication and identity | #66 | #49, #51 |
| AI assistants and model provider | #67 | #8, #15, #50 |
| API gateway | #68 | #7, #15, #18, #51 |
| Orchestrator and workflow engine | #69 | #24, #52 |
| Web application | #70 | #10, #11, #16, #17, #20-#26, #29 |
| GitHub repository integration | #71 | #7, #8, #14, #15, #19, #49 |
| VS Code extension | #72 | #14, #21, #23, #30 |
| Launch, security and Azure removal | #73 | #16, #34, #35, #38, #41, #44 |
| Research and technical spikes | #74 | open now |

A blocked spec cannot be finished in full yet. Some of its tasks may open earlier.

## Iteration plan (7 one-week iterations)

Start Monday 2026-12-21. Every spec and task is assigned to exactly one iteration in the ADLC project. The map and this plan stay outside the iterations.

| Iteration | Dates | Specs | Tasks |
|---|---|---|---|
| 1 - Foundation and research | Dec 21-27 | #64, #74 | #2-#5, #49, #50 |
| 2 - Data model | Dec 28-Jan 3 | #65 | #6, #51, #7, #8 |
| 3 - Auth | Jan 4-10 | #66 | #9-#16 |
| 4 - AI and API | Jan 11-17 | #67, #68 | #52, #17, #18, #19-#25 |
| 5 - Engine and repos | Jan 18-24 | #69, #71 | #27-#32, #40, #26, #41 |
| 6 - Web and extension | Jan 25-31 | #70, #72 | #33-#39, #42-#44 |
| 7 - Launch | Feb 1-7 | #73 | #45-#48 |

## How work moves

1. Open the current iteration in the ADLC project.
2. Read the spec before starting a task.
3. Claim a task by assigning it, then work its acceptance criteria.
4. Close the task and move it to the map Decisions so far when it resolves a decision.
5. At iteration end, roll unfinished or blocked tasks into the next iteration and note why.

## Rules

- Resolve #49 and #50 first so #11, #29 and #40 are not delayed.
- A task that is still blocked at iteration start stays in the backlog.
- The spec issue is the source of truth for scope.
- The project contains the map, this plan, all specs and all tasks.
