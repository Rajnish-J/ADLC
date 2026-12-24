---
issue: 16
title: "[Auth] Audit log"
url: https://github.com/Rajnish-J/ADLC/issues/16
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#66 [Spec] Authentication and identity"
blocked_by:
  - "#12 [Auth] BFF sessions and API bearer verification"
  - "#51 [Data] Stories, tasks, boards and activity schema"
blocking:
  - "#36 [Web] Members, settings, activity and audit"
  - "#46 [Launch] Security review"
  - "#70 [Spec] Web application"
  - "#73 [Spec] Launch, security and Azure removal"
---

# [Auth] Audit log

> Generated from GitHub issue [#16](https://github.com/Rajnish-J/ADLC/issues/16). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As an owner, I want an append-only audit log so that I can see who changed what and from where.

## Acceptance criteria

- [x] `audit_log` records actor, action, target, before/after, client (`web`, `extension`, `api`) and timestamp.
- [x] Every existing mutation (auth, token and project) writes an entry, and a test fails when a new API file writes without one. Member, story, workflow, run and repo entries come with #20, #21, #23, #24 and #26.
- [x] A project audit endpoint is readable by owner/lead and org admins.
- [x] Entries are never updated or deleted by application code.
- [x] Tests assert entries for representative actions.

## Notes

Reference: legacy `apps/api/src/audit.ts`, `auditLog` table, `packages/contracts/src/activity.ts`.
