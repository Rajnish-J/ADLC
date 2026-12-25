---
issue: 31
title: "[Orchestrator] Catalog ownership"
url: https://github.com/Rajnish-J/ADLC/issues/31
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#69 [Spec] Orchestrator and workflow engine"
blocked_by:
  - "#7 [Data] Agents, skills, workflows and runs schema"
  - "#27 [Orchestrator] FastAPI service skeleton and schema parity"
blocking: []
---

# [Orchestrator] Catalog ownership

> Generated from GitHub issue [#31](https://github.com/Rajnish-J/ADLC/issues/31). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a platform engineer, I want the orchestrator to own the catalog so that workflow definitions have one writer.

## Acceptance criteria

- [x] Workflows, agents and skills CRUD live in the orchestrator.
- [x] RBAC is re-checked with a generated `rbac.json` that matches `packages/contracts`.
- [x] A drift test fails when the generated matrix differs.
- [x] The gateway facades keep their existing signatures.
- [x] Tests cover CRUD, permissions and drift.

## Notes

Reference: legacy `app/catalog/`, `app/rbac.json`, `packages/contracts/src/rbac.ts`.
