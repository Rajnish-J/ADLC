---
issue: 47
title: "[Launch] Documentation and ADRs"
url: https://github.com/Rajnish-J/ADLC/issues/47
state: open
labels: [wayfinder:task]
assignees: []
parent: "#62 [Epic] Launch, security and Azure removal"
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

- [ ] README, INSTALL, USAGE and DEPLOYMENT rewritten for v2.
- [ ] ADRs: identity/session, AI provider, orchestrator, GitHub integration.
- [ ] Azure removal note listing what was removed and why.
- [ ] API reference generated from contracts.
- [ ] Docs build/lint passes in CI.

## Notes

All docs must be Azure-free except the removal note.
