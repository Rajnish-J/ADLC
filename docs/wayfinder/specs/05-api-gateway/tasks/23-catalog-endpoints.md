---
issue: 23
title: "[API] Catalog endpoints"
url: https://github.com/Rajnish-J/ADLC/issues/23
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#68 [Spec] API gateway"
blocked_by:
  - "#7 [Data] Agents, skills, workflows and runs schema"
  - "#15 [Auth] RBAC enforcement"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
blocking:
  - "#37 [Web] Agents, skills and memory"
  - "#43 [Extension] Agent and skill discovery plus catalog sync"
  - "#70 [Spec] Web application"
  - "#72 [Spec] VS Code extension"
---

# [API] Catalog endpoints

> Generated from GitHub issue [#23](https://github.com/Rajnish-J/ADLC/issues/23). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a team member, I want catalog endpoints so that agents, skills and workflows can be discovered and configured.

## Acceptance criteria

- [x] List and get agents, skills and workflows with source badges (builtin, platform, repository).
- [x] Create and update platform agents, skills and workflows.
- [x] Enable or disable agents per project.
- [x] Facades call the orchestrator with the shared token and user id.
- [x] Tests cover facade errors and permission checks.
- [x] Mutations write audit entries with `recordAudit()` (#16).

## Notes

Reference: legacy `apps/api/src/catalogRoutes.ts` and the `services/{workflows,agents,sessions,stepSkills}.ts` facades.
