---
issue: 48
title: "[Launch] Remove Azure and legacy code, cut over to v2"
url: https://github.com/Rajnish-J/ADLC/issues/48
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#73 [Spec] Launch, security and Azure removal"
blocked_by:
  - "#45 [Launch] End-to-end smoke path"
  - "#47 [Launch] Documentation and ADRs"
blocking: []
---

# [Launch] Remove Azure and legacy code, cut over to v2

> Generated from GitHub issue [#48](https://github.com/Rajnish-J/ADLC/issues/48). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a maintainer, I want to delete Azure and the legacy tree so that v2 is the only codebase.

## Acceptance criteria

- [x] Delete legacy `apps/`, `packages/`, `services/`, `spike/` and `azure-pipelines.yml`.
- [x] Delete ADO scripts and `.claude/agents/azure-agent`.
- [x] Root workspace points at `v2/`.
- [x] CI fails if `azure`, `entra`, `foundry` or `msal` appears outside the removal note.
- [x] Tag the legacy commit for reference and publish release notes.
- [x] Fresh clone runs the #45 smoke path.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

Destructive: do this only after #45 passes and the owner approves.
