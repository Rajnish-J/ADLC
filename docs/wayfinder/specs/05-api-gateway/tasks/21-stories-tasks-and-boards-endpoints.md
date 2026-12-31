---
issue: 21
title: "[API] Stories, tasks and boards endpoints"
url: https://github.com/Rajnish-J/ADLC/issues/21
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#68 [Spec] API gateway"
blocked_by:
  - "#15 [Auth] RBAC enforcement"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
  - "#51 [Data] Stories, tasks, boards and activity schema"
blocking:
  - "#35 [Web] Story board, story detail and tasks"
  - "#44 [Extension] Governed runs, MCP server and platform views"
  - "#70 [Spec] Web application"
  - "#72 [Spec] VS Code extension"
---

# [API] Stories, tasks and boards endpoints

> Generated from GitHub issue [#21](https://github.com/Rajnish-J/ADLC/issues/21). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a team member, I want story, task and board endpoints so that I can plan and move work.

## Acceptance criteria

- [x] Story list, create, get, update, transition, assign and pickup.
- [x] Task list, create, update and delete as story children.
- [x] Board read/update with columns, ordering and external links.
- [x] My-stories endpoint across projects.
- [x] Validation via contracts; permissions via #15.
- [x] Tests cover transitions, illegal moves and role boundaries.
- [x] Mutations write audit entries with `recordAudit()` (#16).

## Notes

Reference: legacy `apps/api/src/services/stories.ts`, `boardRoutes.ts`, `boardsRoutes.ts`.
