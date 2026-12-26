---
issue: 34
title: "[Web] Dashboard, projects and project home"
url: https://github.com/Rajnish-J/ADLC/issues/34
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#70 [Spec] Web application"
blocked_by:
  - "#20 [API] Projects and members endpoints"
  - "#33 [Web] App shell, auth pages and design system"
blocking:
  - "#45 [Launch] End-to-end smoke path"
  - "#73 [Spec] Launch, security and Azure removal"
---

# [Web] Dashboard, projects and project home

> Generated from GitHub issue [#34](https://github.com/Rajnish-J/ADLC/issues/34). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a user, I want a dashboard and project list so that I can see my work and open a project.

## Acceptance criteria

- [x] Dashboard shows my stories, recent runs and project cards.
- [x] Projects list with search and create dialog.
- [x] Project home with tabs for stories, workflow, agents, code, members, memory, activity and settings.
- [x] Empty, loading and error states.
- [x] E2E smoke covers create project and open it.

## Notes

Reference: legacy `apps/web/src/app/page.tsx`, `projects/[key]/page.tsx`.
