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

This is the execution plan for the v2 rebuild. It explains how the map, feature epics, specs, tasks and project iterations fit together, and the order to work them.

## Hierarchy

- Map #1 is the index and the destination.
- The map has 11 feature epics (#53-#63).
- Each epic has one spec issue and its delivery tasks.
- Specs: #64 Foundation, #65 Data, #66 Auth, #67 AI, #68 API, #69 Orchestrator, #70 Web, #71 Repos, #72 Extension, #73 Launch, #74 Research.

## Spec index

| Spec | Issue | Epic |
|---|---|---|
| Foundation and developer platform | #64 | #53 |
| Data model and shared contracts | #65 | #54 |
| Authentication and identity | #66 | #55 |
| AI assistants and model provider | #67 | #56 |
| API gateway | #68 | #57 |
| Orchestrator and workflow engine | #69 | #58 |
| Web application | #70 | #59 |
| GitHub repository integration | #71 | #60 |
| VS Code extension | #72 | #61 |
| Launch, security and Azure removal | #73 | #62 |
| Research and technical spikes | #74 | #63 |

## Iteration plan (7 one-week iterations)

Start Monday 2026-12-07. Every epic, spec and task is assigned to exactly one iteration in the ADLC project. The map stays outside the iterations as the umbrella.

| Iteration | Dates | Epics | Specs | Tasks |
|---|---|---|---|---|
| 1 - Foundation and research | Dec 7-13 | #53, #63 | #64, #74 | #2, #3, #4, #5, #49, #50 |
| 2 - Data model | Dec 14-20 | #54 | #65 | #6, #51, #7, #8 |
| 3 - Auth | Dec 21-27 | #55 | #66 | #9-#16 |
| 4 - AI and API | Dec 28-Jan 3 | #56, #57 | #67, #68 | #52, #17, #18, #19-#26 |
| 5 - Engine and repos | Jan 4-10 | #58, #60 | #69, #71 | #27-#32, #40, #41 |
| 6 - Web and extension | Jan 11-17 | #59, #61 | #70, #72 | #33-#39, #42-#44 |
| 7 - Launch | Jan 18-24 | #62 | #73 | #45-#48 |

## How work moves

1. Open the current iteration in the ADLC project.
2. Read the epic and its spec before starting a task.
3. Claim a task by assigning it, then work its acceptance criteria.
4. Close the task and move it to the map Decisions so far when it resolves a decision.
5. At iteration end, roll unfinished or blocked tasks into the next iteration and note why.

## Rules

- Resolve #49 and #50 first so #11, #29 and #40 are not delayed.
- A task that is still blocked at iteration start stays in the backlog.
- The spec issue is the source of truth for scope; the epic is the summary.
- The project contains the map, all epics, all specs and all tasks.
