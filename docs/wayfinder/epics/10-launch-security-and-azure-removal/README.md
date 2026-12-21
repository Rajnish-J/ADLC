---
issue: 62
title: "[Epic] Launch, security and Azure removal"
url: https://github.com/Rajnish-J/ADLC/issues/62
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#58 [Epic] Orchestrator and workflow engine"
  - "#61 [Epic] VS Code extension"
  - "#59 [Epic] Web application"
  - "#57 [Epic] API gateway"
  - "#60 [Epic] GitHub repository integration"
blocking: []
---

# [Epic] Launch, security and Azure removal

> Generated from GitHub issue [#62](https://github.com/Rajnish-J/ADLC/issues/62). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a maintainer, I want a secure, documented, Azure-free v2 so that I can retire v1 with confidence.

## Scope

- end-to-end smoke path
- security review
- documentation and ADRs
- Azure and legacy removal with cutover

## Spec

- [ ] #73

## Child tickets

- [ ] #45 [Launch] End-to-end smoke path
- [ ] #46 [Launch] Security review
- [ ] #47 [Launch] Documentation and ADRs
- [ ] #48 [Launch] Remove Azure and legacy code, cut over to v2

## Acceptance criteria

- [ ] The smoke path passes in CI.
- [ ] Security findings are fixed or ticketed.
- [ ] Docs cover run, install, usage and deployment.
- [ ] A grep gate proves no Azure reference remains.

## Definition of done

All child tickets are closed and the map definition of done is met.
