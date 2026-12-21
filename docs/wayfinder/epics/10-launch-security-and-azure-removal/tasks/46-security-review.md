---
issue: 46
title: "[Launch] Security review"
url: https://github.com/Rajnish-J/ADLC/issues/46
state: open
labels: [wayfinder:task]
assignees: []
parent: "#73 [Spec] Launch, security and Azure removal"
blocked_by:
  - "#15 [Auth] RBAC enforcement"
  - "#41 [Repo] Code editing, commit, branch and catalog import"
  - "#16 [Auth] Audit log"
  - "#26 [API] Repository endpoints (GitHub only)"
blocking: []
---

# [Launch] Security review

> Generated from GitHub issue [#46](https://github.com/Rajnish-J/ADLC/issues/46). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a security reviewer, I want the rebuild reviewed before launch so that OAuth, tokens and repos are safe.

## Acceptance criteria

- [ ] Review OAuth state/PKCE, cookie flags, CSRF and session rotation.
- [ ] Review PAT hashing, repo token encryption and MCP loopback binding.
- [ ] Dependency audit and secret scanning in CI.
- [ ] Threat model documented for web, API, orchestrator and extension.
- [ ] Findings fixed or ticketed before cutover.

## Notes

Reference: legacy security notes in ADRs and `REPO_CREDENTIAL_KEY` handling.
