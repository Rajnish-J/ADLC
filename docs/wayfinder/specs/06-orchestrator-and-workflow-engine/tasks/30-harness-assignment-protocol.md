---
issue: 30
title: "[Orchestrator] Harness assignment protocol"
url: https://github.com/Rajnish-J/ADLC/issues/30
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#69 [Spec] Orchestrator and workflow engine"
blocked_by:
  - "#24 [API] Runs, approvals and SSE"
  - "#29 [Orchestrator] Run lifecycle with durable checkpoints"
blocking:
  - "#44 [Extension] Governed runs, MCP server and platform views"
  - "#72 [Spec] VS Code extension"
---

# [Orchestrator] Harness assignment protocol

> Generated from GitHub issue [#30](https://github.com/Rajnish-J/ADLC/issues/30). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a run owner, I want per-step harness assignment so that Plan can run in Claude Code and Implement in Copilot.

## Acceptance criteria

- [x] Create, deliver, submit and cancel step assignments.
- [x] Steps may pin a harness; unpinned steps use the run harness.
- [x] A run starts only if one online window has every required harness.
- [x] Missing harnesses return 409 `missing_harnesses`.
- [x] Handoff ends the current harness turn.
- [x] Tests cover pinned, unpinned and missing harnesses.

## Notes

Reference: legacy `app/harness/assignments.py`, `harnesses.py`, extension `src/platform`.
