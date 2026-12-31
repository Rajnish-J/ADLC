---
issue: 11
title: "[Auth] GitHub OAuth sign-in"
url: https://github.com/Rajnish-J/ADLC/issues/11
state: closed
labels: [wayfinder:task]
assignees: [Rajnish-J]
parent: "#66 [Spec] Authentication and identity"
blocked_by:
  - "#9 [Auth] Decide identity linking and session model"
  - "#49 [Research] GitHub auth and token strategy"
blocking:
  - "#33 [Web] App shell, auth pages and design system"
  - "#70 [Spec] Web application"
---

# [Auth] GitHub OAuth sign-in

> Generated from GitHub issue [#11](https://github.com/Rajnish-J/ADLC/issues/11). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a user, I want to sign in with GitHub so that my GitHub identity can access the platform.

## Acceptance criteria

- [x] Start and callback routes with state + PKCE.
- [x] Sign-in uses a GitHub App with Account → Email addresses: read; no OAuth scopes.
- [x] Primary verified email is resolved from the GitHub API when the profile email is private.
- [x] A GitHub identity creates or links a user through the #9 rules.
- [x] Errors and rate limits are surfaced as typed errors.
- [x] Tests cover first sign-in, private email and failure paths.

## Notes

Depends on #49 for the OAuth App vs GitHub App decision. Do not request repo scopes at sign-in.
