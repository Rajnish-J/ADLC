---
issue: 75
title: "[Plan] v2 execution plan, specs and sprint"
url: https://github.com/Rajnish-J/ADLC/issues/75
state: open
labels: [wayfinder:map]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by: []
blocking: []
---

# [Plan] v2 execution plan, specs and sprint

> Generated from GitHub issue [#75](https://github.com/Rajnish-J/ADLC/issues/75). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Purpose

This is the execution plan for the v2 rebuild. It explains how the map, specs, tasks and the sprint fit together, and the order to work them.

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

## Sprint

There is one sprint, "Sprint 1", with no start or end date. It holds every spec (#64-#74) and all of their sub-issues. The map and this plan stay outside it.

The blockers set the order of work, not the calendar. The spec index above shows what each spec waits for.

## How work moves

1. Open the "Sprint 1" view in the ADLC project.
2. Read the spec before starting a task.
3. Claim a task by assigning it, then work its acceptance criteria.
4. Close the task and move it to the map Decisions so far when it resolves a decision.
5. Unfinished or blocked tasks stay in the sprint. Note on the issue why a task is blocked.

## Rules

- Resolve #49 and #50 first so #11, #29 and #40 are not delayed.
- A blocked task stays in Backlog until its blockers close.
- The spec issue is the source of truth for scope.
- The project contains the map, this plan, all specs and all tasks.
