---
issue: 37
title: "[Web] Agents, skills and memory"
url: https://github.com/Rajnish-J/ADLC/issues/37
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#70 [Spec] Web application"
blocked_by:
  - "#22 [API] Memory endpoints"
  - "#23 [API] Catalog endpoints"
  - "#33 [Web] App shell, auth pages and design system"
blocking: []
---

# [Web] Agents, skills and memory

> Generated from GitHub issue [#37](https://github.com/Rajnish-J/ADLC/issues/37). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a team member, I want agents, skills and memory pages so that I can inspect and curate platform knowledge.

## Acceptance criteria

- [x] Catalog lists with source badges and filters.
- [x] Agent and skill detail with edit.
- [x] Enable or disable an agent for the project.
- [x] Memory list, create, search and status controls.
- [x] E2E covers enabling an agent and creating a memory item.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

Reference: legacy `agents/`, `skills/`, `memory/`.
