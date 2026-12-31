---
issue: 36
title: "[Web] Members, settings, activity and audit"
url: https://github.com/Rajnish-J/ADLC/issues/36
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#70 [Spec] Web application"
blocked_by:
  - "#16 [Auth] Audit log"
  - "#20 [API] Projects and members endpoints"
  - "#25 [API] Profile, settings and org endpoints"
  - "#33 [Web] App shell, auth pages and design system"
blocking: []
---

# [Web] Members, settings, activity and audit

> Generated from GitHub issue [#36](https://github.com/Rajnish-J/ADLC/issues/36). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As an owner, I want member, settings, activity and audit pages so that I can administer a project.

## Acceptance criteria

- [x] Members table with role changes and removal.
- [x] Settings for name, key, archive and allowed harnesses.
- [x] Activity feed and audit table with filters.
- [x] Controls are permission-gated.
- [x] E2E covers inviting a member and changing a role.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

Reference: legacy `members/`, `settings/`, `activity/`.
