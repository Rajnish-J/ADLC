---
issue: 46
title: "[Launch] Security review"
url: https://github.com/Rajnish-J/ADLC/issues/46
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#73 [Spec] Launch, security and Azure removal"
blocked_by:
  - "#15 [Auth] RBAC enforcement"
  - "#16 [Auth] Audit log"
  - "#26 [API] Repository endpoints (GitHub only)"
  - "#41 [Repo] Code editing, commit, branch and catalog import"
blocking: []
---

# [Launch] Security review

> Generated from GitHub issue [#46](https://github.com/Rajnish-J/ADLC/issues/46). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a security reviewer, I want the rebuild reviewed before launch so that OAuth, tokens and repos are safe.

## Acceptance criteria

- [x] Review OAuth state/PKCE, cookie flags, CSRF and session rotation.
- [x] Review PAT hashing, repo token encryption and MCP loopback binding.
- [x] Dependency audit and secret scanning in CI.
- [x] Threat model documented for web, API, orchestrator and extension.
- [x] Findings fixed or ticketed before cutover.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

Reference: legacy security notes in ADRs and `REPO_CREDENTIAL_KEY` handling.
