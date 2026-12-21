---
issue: 48
title: "[Launch] Remove Azure and legacy code, cut over to v2"
url: https://github.com/Rajnish-J/ADLC/issues/48
state: open
labels: [wayfinder:task]
assignees: []
parent: "#62 [Epic] Launch, security and Azure removal"
blocked_by:
  - "#47 [Launch] Documentation and ADRs"
  - "#45 [Launch] End-to-end smoke path"
blocking: []
---

# [Launch] Remove Azure and legacy code, cut over to v2

> Generated from GitHub issue [#48](https://github.com/Rajnish-J/ADLC/issues/48). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a maintainer, I want to delete Azure and the legacy tree so that v2 is the only codebase.

## Acceptance criteria

- [ ] Delete legacy `apps/`, `packages/`, `services/`, `spike/` and `azure-pipelines.yml`.
- [ ] Delete ADO scripts and `.claude/agents/azure-agent`.
- [ ] Root workspace points at `v2/`.
- [ ] CI fails if `azure`, `entra`, `foundry` or `msal` appears outside the removal note.
- [ ] Tag the legacy commit for reference and publish release notes.
- [ ] Fresh clone runs the LAU-1 smoke path.

## Notes

Destructive: do this only after LAU-1 passes and the owner approves.
