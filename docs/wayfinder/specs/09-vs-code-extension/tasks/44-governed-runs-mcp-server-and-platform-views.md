---
issue: 44
title: "[Extension] Governed runs, MCP server and platform views"
url: https://github.com/Rajnish-J/ADLC/issues/44
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#72 [Spec] VS Code extension"
blocked_by:
  - "#21 [API] Stories, tasks and boards endpoints"
  - "#24 [API] Runs, approvals and SSE"
  - "#30 [Orchestrator] Harness assignment protocol"
  - "#42 [Extension] Extension skeleton and platform PAT sign-in"
blocking:
  - "#45 [Launch] End-to-end smoke path"
  - "#73 [Spec] Launch, security and Azure removal"
---

# [Extension] Governed runs, MCP server and platform views

> Generated from GitHub issue [#44](https://github.com/Rajnish-J/ADLC/issues/44). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want governed runs and platform views inside VS Code so that I can execute workflows in my harness.

## Acceptance criteria

- [x] Request and claim a run; open the browser handoff link.
- [x] Loopback MCP server exposes next-step, submit-plan, complete-step and memory tools.
- [x] Per-harness config for MCP/hooks; basic file checkpoints for others.
- [x] Platform stories view and chat participant.
- [x] Tests cover the protocol and handoff.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

Reference: legacy `src/runtime`, `src/chat`, `src/platform`; keep the MCP loopback-only.
