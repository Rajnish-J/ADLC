---
issue: 49
title: "[Research] GitHub auth and token strategy"
url: https://github.com/Rajnish-J/ADLC/issues/49
state: closed
labels: [wayfinder:research]
assignees: []
parent: "#74 [Spec] Research and technical spikes"
blocked_by: []
blocking:
  - "#11 [Auth] GitHub OAuth sign-in"
  - "#40 [Repo] GitHub provider core"
  - "#66 [Spec] Authentication and identity"
  - "#71 [Spec] GitHub repository integration"
---

# [Research] GitHub auth and token strategy

> Generated from GitHub issue [#49](https://github.com/Rajnish-J/ADLC/issues/49). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Research

Which GitHub authentication mechanism should v2 use for sign-in and repository access, and how should those tokens be stored?

## Questions

- OAuth App vs GitHub App vs fine-grained PAT for each use case.
- Minimal scopes for sign-in (email) versus repo read/write.
- Token lifetime, refresh, revocation and org restrictions.
- Whether one connection can cover multiple owners.
- Recommended storage and encryption.

## Acceptance criteria

- [x] A short report compares the options with a recommendation.
- [x] The report names exact scopes and API endpoints.
- [x] It unblocks #11 and #40.
- [x] Sources are cited.

## Notes

Research ticket: AFK, external docs required. Do not change code.
