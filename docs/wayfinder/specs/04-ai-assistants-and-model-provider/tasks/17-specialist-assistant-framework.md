---
issue: 17
title: "[AI] Specialist assistant framework"
url: https://github.com/Rajnish-J/ADLC/issues/17
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#67 [Spec] AI assistants and model provider"
blocked_by:
  - "#6 [Data] Identity, org, project and membership schema"
  - "#15 [Auth] RBAC enforcement"
  - "#52 [AI] Provider-agnostic OpenAI-compatible model client"
blocking:
  - "#39 [Web] Code browser, connections, chat and work items"
  - "#70 [Spec] Web application"
---

# [AI] Specialist assistant framework

> Generated from GitHub issue [#17](https://github.com/Rajnish-J/ADLC/issues/17). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a user, I want specialist assistants that can draft and change platform data safely so that I can build without leaving chat.

## Acceptance criteria

- [x] Assistants: default, workflows, projects, agents, skills, stories, memory, runs, portfolio, repos.
- [x] Tools are filtered by the caller's permissions.
- [x] New artifacts are drafted first and created only after Review and submit.
- [x] Mutations require a signed Approve/Reject card that the model cannot bypass.
- [x] Every change is audited with `via: web:chat` or `extension:chat`.
- [x] Tests cover tool filtering, draft submit and approval enforcement.

## Notes

Reference: legacy `apps/api/src/chat/agents/README.md` and `apps/api/src/chat/chatRoutes.ts`.
