---
issue: 51
title: "[Data] Stories, tasks, boards and activity schema"
url: https://github.com/Rajnish-J/ADLC/issues/51
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#65 [Spec] Data model and shared contracts"
blocked_by:
  - "#6 [Data] Identity, org, project and membership schema"
blocking:
  - "#16 [Auth] Audit log"
  - "#21 [API] Stories, tasks and boards endpoints"
  - "#66 [Spec] Authentication and identity"
  - "#68 [Spec] API gateway"
---

# [Data] Stories, tasks, boards and activity schema

> Generated from GitHub issue [#51](https://github.com/Rajnish-J/ADLC/issues/51). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a backend engineer, I want the story, task, board and activity schema plus contracts so that delivery work can be tracked end to end.

## Acceptance criteria

- [x] Tables: `stories`, `story_tasks`, `project_boards`, `story_external_links`, `story_activity`, `audit_log`.
- [x] Stories have a per-project number, status, priority, assignee, labels, acceptance criteria and timestamps.
- [x] Tasks are native child items of a story and can link to a GitHub issue.
- [x] Board columns and ordering are persisted; one default board per project.
- [x] Enums for status, priority and activity kind; transition rules live in contracts.
- [x] Contracts export create/update/transition inputs and story DTOs.
- [x] Indexes support board queries and the my-stories view.

## Notes

Reference: legacy schema tables `stories`, `storyTasks`, `projectBoards`, `storyExternalLinks`, `auditLog`, and `packages/contracts/src/stories.ts` / `tasks.ts`.
