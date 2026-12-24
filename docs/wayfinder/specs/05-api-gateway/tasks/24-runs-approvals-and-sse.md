---
issue: 24
title: "[API] Runs, approvals and SSE"
url: https://github.com/Rajnish-J/ADLC/issues/24
state: closed
labels: [wayfinder:task]
assignees: [Rajnish-J]
parent: "#68 [Spec] API gateway"
blocked_by:
  - "#7 [Data] Agents, skills, workflows and runs schema"
  - "#15 [Auth] RBAC enforcement"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
blocking:
  - "#30 [Orchestrator] Harness assignment protocol"
  - "#38 [Web] Workflow canvas, runs and approvals"
  - "#44 [Extension] Governed runs, MCP server and platform views"
  - "#69 [Spec] Orchestrator and workflow engine"
  - "#70 [Spec] Web application"
---

# [API] Runs, approvals and SSE

> Generated from GitHub issue [#24](https://github.com/Rajnish-J/ADLC/issues/24). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a user, I want run endpoints so that I can start, follow and approve governed workflows.

## Acceptance criteria

- [x] Start a run, claim it, cancel it, and approve or reject a paused step.
- [x] Run detail includes steps, events, evaluations and changes.
- [x] SSE emits run and step events to authorized subscribers.
- [x] Orchestrator errors map to the shared HTTP error contract.
- [x] Tests cover lifecycle transitions and unauthorized access.
- [x] Mutations write audit entries with `recordAudit()` (#16).

## Notes

Reference: legacy `apps/api/src/workRoutes.ts`, `services/runs`, `packages/contracts/src/work.ts`.
