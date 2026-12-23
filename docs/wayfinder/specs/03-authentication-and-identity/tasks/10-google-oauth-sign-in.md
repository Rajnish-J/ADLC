---
issue: 10
title: "[Auth] Google OAuth sign-in"
url: https://github.com/Rajnish-J/ADLC/issues/10
state: closed
labels: [wayfinder:task]
assignees: [Rajnish-J]
parent: "#66 [Spec] Authentication and identity"
blocked_by:
  - "#9 [Auth] Decide identity linking and session model"
blocking:
  - "#33 [Web] App shell, auth pages and design system"
  - "#70 [Spec] Web application"
---

# [Auth] Google OAuth sign-in

> Generated from GitHub issue [#10](https://github.com/Rajnish-J/ADLC/issues/10). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a user, I want to sign in with Google so that I can access the platform with my work account.

## Acceptance criteria

- [x] `GET /api/auth/google/start` sets state and PKCE, then redirects to Google.
- [x] `GET /api/auth/google/callback` validates state, exchanges the code and verifies the ID token.
- [x] A verified email creates or links a user through the #9 rules.
- [x] Denied consent, expired state and unverified email return typed errors.
- [x] No client secret or token is exposed to the browser.
- [x] Tests use a mocked provider and cover first sign-in, returning user and failure paths.

## Notes

Reference: legacy `apps/web/src/app/api/auth/*` and `apps/web/src/server/msal.ts` for flow shape only - replace Entra with Google.
