---
issue: 25
title: "[API] Profile, settings and org endpoints"
url: https://github.com/Rajnish-J/ADLC/issues/25
state: closed
labels: [wayfinder:task]
assignees: [Rajnish-J]
parent: "#68 [Spec] API gateway"
blocked_by:
  - "#6 [Data] Identity, org, project and membership schema"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
blocking:
  - "#36 [Web] Members, settings, activity and audit"
  - "#70 [Spec] Web application"
---

# [API] Profile, settings and org endpoints

> Generated from GitHub issue [#25](https://github.com/Rajnish-J/ADLC/issues/25). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a user, I want profile, settings and org endpoints so that I can manage my account and the organization directory.

## Acceptance criteria

- [x] `GET /api/v1/me` with capabilities; update display name and preferences.
- [x] Org directory for member pickers; org settings for admins.
- [x] Access-token management contract for the web settings page.
- [x] Tests cover self-service and admin-only boundaries.

## Notes

Reference: legacy `profileRoutes.ts`, `settingsRoutes.ts`, `orgRoutes.ts`.
