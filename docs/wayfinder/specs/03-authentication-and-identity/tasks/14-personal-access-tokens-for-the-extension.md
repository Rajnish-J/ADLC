---
issue: 14
title: "[Auth] Personal access tokens for the extension"
url: https://github.com/Rajnish-J/ADLC/issues/14
state: closed
labels: [wayfinder:task]
assignees: [Rajnish-J]
parent: "#66 [Spec] Authentication and identity"
blocked_by:
  - "#12 [Auth] BFF sessions and API bearer verification"
blocking:
  - "#40 [Repo] GitHub provider core"
  - "#42 [Extension] Extension skeleton and platform PAT sign-in"
  - "#71 [Spec] GitHub repository integration"
  - "#72 [Spec] VS Code extension"
---

# [Auth] Personal access tokens for the extension

> Generated from GitHub issue [#14](https://github.com/Rajnish-J/ADLC/issues/14). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want personal access tokens so that the VS Code extension can sign in without a browser session.

## Acceptance criteria

- [x] Create, list and revoke PATs from the web settings page.
- [x] Tokens use the `sdlc_pat_` prefix, are hashed at rest and shown once.
- [x] PAT auth works on the API and records `authMethod = token`.
- [x] A PAT cannot list or mint other tokens; it can revoke itself.
- [x] Expiry and `last_used_at` are recorded.
- [x] Tests cover creation, use, revocation and privilege boundaries.

## Notes

Reference: legacy `apps/api/src/services/accessTokens.ts`, `packages/contracts/src/accessTokens.ts`.
