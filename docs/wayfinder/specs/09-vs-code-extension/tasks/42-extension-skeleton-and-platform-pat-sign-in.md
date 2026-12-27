---
issue: 42
title: "[Extension] Extension skeleton and platform PAT sign-in"
url: https://github.com/Rajnish-J/ADLC/issues/42
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#72 [Spec] VS Code extension"
blocked_by:
  - "#2 [Foundation] Scaffold the v2 monorepo and toolchain"
  - "#14 [Auth] Personal access tokens for the extension"
blocking:
  - "#43 [Extension] Agent and skill discovery plus catalog sync"
  - "#44 [Extension] Governed runs, MCP server and platform views"
---

# [Extension] Extension skeleton and platform PAT sign-in

> Generated from GitHub issue [#42](https://github.com/Rajnish-J/ADLC/issues/42). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want to sign in to the platform from VS Code with a PAT so that I can use governed runs without Microsoft or Azure auth.

## Acceptance criteria

- [x] TypeScript extension with esbuild and VSIX packaging.
- [x] Sign in with platform URL + PAT; show connection state in the status bar.
- [x] Commands: sign in, sign out, open web.
- [x] All Microsoft/Entra/Foundry auth code is deleted, not disabled.
- [x] Tests cover token storage and connection state.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

Reference: legacy `apps/extension/src/auth`, `src/platform`; remove `src/foundry` and Azure auth.
