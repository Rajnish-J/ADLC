---
issue: 21
title: "[API] Stories, tasks and boards endpoints"
url: https://github.com/Rajnish-J/ADLC/issues/21
state: open
labels: [wayfinder:task]
assignees: []
parent: "#68 [Spec] API gateway"
blocked_by:
  - "#51 [Data] Stories, tasks, boards and activity schema"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
  - "#15 [Auth] RBAC enforcement"
blocking:
  - "#35 [Web] Story board, story detail and tasks"
  - "#44 [Extension] Governed runs, MCP server and platform views"
---

# [API] Stories, tasks and boards endpoints

> Generated from GitHub issue [#21](https://github.com/Rajnish-J/ADLC/issues/21). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a team member, I want story, task and board endpoints so that I can plan and move work.

## Acceptance criteria

- [ ] Story list, create, get, update, transition, assign and pickup.
- [ ] Task list, create, update and delete as story children.
- [ ] Board read/update with columns, ordering and external links.
- [ ] My-stories endpoint across projects.
- [ ] Validation via contracts; permissions via AUT-7.
- [ ] Tests cover transitions, illegal moves and role boundaries.

## Notes

Reference: legacy `apps/api/src/services/stories.ts`, `boardRoutes.ts`, `boardsRoutes.ts`.
