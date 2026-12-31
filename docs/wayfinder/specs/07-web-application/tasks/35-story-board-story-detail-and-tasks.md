---
issue: 35
title: "[Web] Story board, story detail and tasks"
url: https://github.com/Rajnish-J/ADLC/issues/35
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#70 [Spec] Web application"
blocked_by:
  - "#21 [API] Stories, tasks and boards endpoints"
  - "#33 [Web] App shell, auth pages and design system"
blocking:
  - "#45 [Launch] End-to-end smoke path"
  - "#73 [Spec] Launch, security and Azure removal"
---

# [Web] Story board, story detail and tasks

> Generated from GitHub issue [#35](https://github.com/Rajnish-J/ADLC/issues/35). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a team member, I want a story board and story detail so that I can plan, move and complete work.

## Acceptance criteria

- [x] Kanban board with drag between statuses and optimistic update.
- [x] Story detail with acceptance criteria, tasks, assignee, activity and transitions.
- [x] Create and edit story forms with validation.
- [x] Live refresh from SSE.
- [x] E2E covers create, move and complete a story.

## Notes

Reference: legacy story pages under `projects/[key]/stories`.
