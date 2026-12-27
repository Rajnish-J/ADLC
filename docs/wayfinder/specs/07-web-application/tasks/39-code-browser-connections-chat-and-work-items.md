---
issue: 39
title: "[Web] Code browser, connections, chat and work items"
url: https://github.com/Rajnish-J/ADLC/issues/39
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#70 [Spec] Web application"
blocked_by:
  - "#17 [AI] Specialist assistant framework"
  - "#22 [API] Memory endpoints"
  - "#26 [API] Repository endpoints (GitHub only)"
  - "#33 [Web] App shell, auth pages and design system"
blocking: []
---

# [Web] Code browser, connections, chat and work items

> Generated from GitHub issue [#39](https://github.com/Rajnish-J/ADLC/issues/39). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want code browsing, connections, chat and work items so that I can work with the repo and assistants from the web.

## Acceptance criteria

- [x] Monaco read-only view with edit, draft, diff and commit.
- [x] Git connections page for GitHub tokens only.
- [x] Chat with streaming, specialist switching, drafts and approve/reject cards.
- [x] Work items page and me/settings page.
- [x] E2E covers opening a file, saving a draft and sending a chat message.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

Reference: legacy `code/`, `connections/`, `chat/`, `work-items/`, `me/`, `settings/`.
