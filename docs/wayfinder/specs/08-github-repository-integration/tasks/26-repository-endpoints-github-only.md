---
issue: 26
title: "[API] Repository endpoints (GitHub only)"
url: https://github.com/Rajnish-J/ADLC/issues/26
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#71 [Spec] GitHub repository integration"
blocked_by:
  - "#8 [Data] Memory, embeddings and repository mirror schema"
  - "#15 [Auth] RBAC enforcement"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
  - "#40 [Repo] GitHub provider core"
blocking:
  - "#39 [Web] Code browser, connections, chat and work items"
  - "#41 [Repo] Code editing, commit, branch and catalog import"
  - "#46 [Launch] Security review"
  - "#70 [Spec] Web application"
---

# [API] Repository endpoints (GitHub only)

> Generated from GitHub issue [#26](https://github.com/Rajnish-J/ADLC/issues/26). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want GitHub repository endpoints so that I can link a repo, browse code and commit an edit.

## Acceptance criteria

- [x] Link a repo by URL; list linked repos; trigger sync.
- [x] List branches and files; read a file's text.
- [x] Save a draft and review a diff (commit and branch creation: #41).
- [x] Reject unsupported providers and any Azure Repos input.
- [x] Developer role required for writes; viewers read-only.
- [x] Tests cover link, sync, conflict and permission paths.
- [x] Mutations write audit entries with `recordAudit()` (#16).

## Notes

Reference: legacy `repoRoutes.ts`, `connectionRoutes.ts`, `apps/api/src/repo/`. Keep GitHub only.
