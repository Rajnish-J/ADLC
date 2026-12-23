---
issue: 12
title: "[Auth] BFF sessions and API bearer verification"
url: https://github.com/Rajnish-J/ADLC/issues/12
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#66 [Spec] Authentication and identity"
blocked_by:
  - "#9 [Auth] Decide identity linking and session model"
blocking:
  - "#13 [Auth] Env-gated dev bypass"
  - "#14 [Auth] Personal access tokens for the extension"
  - "#15 [Auth] RBAC enforcement"
  - "#16 [Auth] Audit log"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
  - "#33 [Web] App shell, auth pages and design system"
---

# [Auth] BFF sessions and API bearer verification

> Generated from GitHub issue [#12](https://github.com/Rajnish-J/ADLC/issues/12). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a signed-in user, I want a secure session shared by the web app and API so that I stay signed in and every request is attributable.

## Acceptance criteria

- [x] Encrypted, httpOnly, sameSite cookie set by the Next.js BFF; secure in production.
- [x] Session rotation on privilege change and sign-out clears the cookie.
- [x] The Next proxy forwards a short-lived signed bearer to the API.
- [x] The API verifies the bearer, resolves the user and rejects expired or tampered tokens.
- [x] CSRF protection on mutating requests.
- [x] 401 responses redirect the web app to login without a redirect loop.
- [x] Integration tests cover sign-in, expiry, tampering and sign-out.

## Notes

Reference: legacy `apps/web/src/app/api/session/route.ts`, `apps/web/src/middleware.ts`, `apps/api/src/auth.ts`.
