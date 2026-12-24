---
issue: 20
title: "[API] Projects and members endpoints"
url: https://github.com/Rajnish-J/ADLC/issues/20
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#68 [Spec] API gateway"
blocked_by:
  - "#15 [Auth] RBAC enforcement"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
blocking:
  - "#34 [Web] Dashboard, projects and project home"
  - "#36 [Web] Members, settings, activity and audit"
  - "#70 [Spec] Web application"
---

# [API] Projects and members endpoints

> Generated from GitHub issue [#20](https://github.com/Rajnish-J/ADLC/issues/20). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As an admin or owner, I want project and member endpoints so that I can create projects and manage access.

## Acceptance criteria

- [x] List, create and get projects; archive and update settings.
- [x] Add, update and remove members with role validation.
- [x] Permissions enforced by #15; org admins see all projects.
- [x] Mutations write audit entries and emit events.
- [x] Contract tests cover success, forbidden and not-found cases.

## Notes

Reference: legacy `apps/api/src/services/projects.ts`, `routes.ts`.
