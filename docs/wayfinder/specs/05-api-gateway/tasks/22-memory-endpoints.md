---
issue: 22
title: "[API] Memory endpoints"
url: https://github.com/Rajnish-J/ADLC/issues/22
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#68 [Spec] API gateway"
blocked_by:
  - "#8 [Data] Memory, embeddings and repository mirror schema"
  - "#18 [AI] Chat persistence and embeddings-backed memory search"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
blocking:
  - "#37 [Web] Agents, skills and memory"
  - "#39 [Web] Code browser, connections, chat and work items"
  - "#70 [Spec] Web application"
---

# [API] Memory endpoints

> Generated from GitHub issue [#22](https://github.com/Rajnish-J/ADLC/issues/22). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a team member, I want memory endpoints so that project and story knowledge can be captured and searched.

## Acceptance criteria

- [x] List, create, update, archive and search memory items.
- [x] Scope and kind filters; keyword and semantic search.
- [x] Permissions enforced; viewers can read, developers can write.
- [x] Tests cover filters, search and permissions.

## Notes

Reference: legacy `apps/api/src/memoryRoutes.ts`.
