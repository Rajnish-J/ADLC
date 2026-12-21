---
issue: 13
title: "[Auth] Env-gated dev bypass"
url: https://github.com/Rajnish-J/ADLC/issues/13
state: open
labels: [wayfinder:task]
assignees: []
parent: "#66 [Spec] Authentication and identity"
blocked_by:
  - "#12 [Auth] BFF sessions and API bearer verification"
blocking: []
---

# [Auth] Env-gated dev bypass

> Generated from GitHub issue [#13](https://github.com/Rajnish-J/ADLC/issues/13). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want an env-gated dev sign-in so that I can run the app offline without OAuth credentials.

## Acceptance criteria

- [ ] `AUTH_MODE=dev` selects a seeded user via header or cookie.
- [ ] Boot fails when `AUTH_MODE=dev` and `NODE_ENV=production`.
- [ ] The web login page shows a dev user picker only in dev mode.
- [ ] Dev users are seeded by FND-3.
- [ ] Tests assert production refusal and successful dev resolution.

## Notes

Reference: legacy `apps/api/src/auth.ts` dev branch and the web login page.
