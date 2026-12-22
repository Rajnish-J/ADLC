---
issue: 33
title: "[Web] App shell, auth pages and design system"
url: https://github.com/Rajnish-J/ADLC/issues/33
state: open
labels: [wayfinder:prototype]
assignees: []
parent: "#70 [Spec] Web application"
blocked_by:
  - "#12 [Auth] BFF sessions and API bearer verification"
  - "#11 [Auth] GitHub OAuth sign-in"
  - "#10 [Auth] Google OAuth sign-in"
blocking:
  - "#34 [Web] Dashboard, projects and project home"
  - "#35 [Web] Story board, story detail and tasks"
  - "#36 [Web] Members, settings, activity and audit"
  - "#37 [Web] Agents, skills and memory"
  - "#38 [Web] Workflow canvas, runs and approvals"
  - "#39 [Web] Code browser, connections, chat and work items"
---

# [Web] App shell, auth pages and design system

> Generated from GitHub issue [#33](https://github.com/Rajnish-J/ADLC/issues/33). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a user, I want a fast, accessible app shell with Google and GitHub sign-in so that I can reach my work in one step.

## Acceptance criteria

- [ ] Next.js App Router with sidebar, top bar and responsive layout.
- [ ] Login page with Google and GitHub buttons, typed error states and a dev picker in dev mode.
- [ ] Protected routes and a session provider.
- [ ] Design tokens for color, spacing, typography and dark mode.
- [ ] A clickable prototype is approved before feature pages are built.
- [ ] Lighthouse accessibility >= 90 on the shell.

## Notes

This is a prototype ticket: build the shell and one representative page, get sign-off, then proceed. Reference: legacy `apps/web/src/app/layout.tsx`, `login/`.
