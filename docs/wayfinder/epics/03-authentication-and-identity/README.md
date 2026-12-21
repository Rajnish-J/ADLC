---
issue: 55
title: "[Epic] Authentication and identity"
url: https://github.com/Rajnish-J/ADLC/issues/55
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#54 [Epic] Data model and shared contracts"
blocking:
  - "#57 [Epic] API gateway"
  - "#59 [Epic] Web application"
  - "#60 [Epic] GitHub repository integration"
  - "#61 [Epic] VS Code extension"
---

# [Epic] Authentication and identity

> Generated from GitHub issue [#55](https://github.com/Rajnish-J/ADLC/issues/55). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a user, I want to sign in with Google or GitHub and have exactly the permissions my role allows so that access is secure and attributable.

## Scope

- identity linking and session decision
- Google and GitHub OAuth
- BFF session and API bearer verification
- env-gated dev bypass
- personal access tokens for the extension
- RBAC enforcement
- audit log

## Spec

- [ ] #66

## Child tickets

- [ ] #9 [Auth] Decide identity linking and session model
- [ ] #10 [Auth] Google OAuth sign-in
- [ ] #11 [Auth] GitHub OAuth sign-in
- [ ] #12 [Auth] BFF sessions and API bearer verification
- [ ] #13 [Auth] Env-gated dev bypass
- [ ] #14 [Auth] Personal access tokens for the extension
- [ ] #15 [Auth] RBAC enforcement
- [ ] #16 [Auth] Audit log

## Acceptance criteria

- [ ] Both providers sign in end to end.
- [ ] Sessions survive normal navigation and expire safely.
- [ ] RBAC is enforced in services, not only routes.
- [ ] Auth and admin actions appear in the audit log.
- [ ] No Microsoft, Entra or Azure auth code remains.

## Definition of done

All child tickets are closed and the map definition of done is met.
