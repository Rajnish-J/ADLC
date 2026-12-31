---
issue: 47
title: "[Launch] Documentation and ADRs"
url: https://github.com/Rajnish-J/ADLC/issues/47
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#73 [Spec] Launch, security and Azure removal"
blocked_by:
  - "#2 [Foundation] Scaffold the v2 monorepo and toolchain"
blocking:
  - "#48 [Launch] Remove Azure and legacy code, cut over to v2"
---

# [Launch] Documentation and ADRs

> Generated from GitHub issue [#47](https://github.com/Rajnish-J/ADLC/issues/47). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a new contributor, I want complete v2 docs so that I can run, deploy and extend the platform.

## Acceptance criteria

- [x] README, INSTALL, USAGE and DEPLOYMENT rewritten for v2.
- [x] ADRs: identity/session, AI provider, orchestrator, GitHub integration.
- [x] Azure removal note listing what was removed and why.
- [x] API reference generated from contracts.
- [x] Docs build/lint passes in CI.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

All docs must be Azure-free except the removal note.
