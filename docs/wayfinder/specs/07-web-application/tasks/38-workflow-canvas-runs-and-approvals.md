---
issue: 38
title: "[Web] Workflow canvas, runs and approvals"
url: https://github.com/Rajnish-J/ADLC/issues/38
state: closed
labels: [wayfinder:prototype]
assignees: []
parent: "#70 [Spec] Web application"
blocked_by:
  - "#24 [API] Runs, approvals and SSE"
  - "#29 [Orchestrator] Run lifecycle with durable checkpoints"
  - "#33 [Web] App shell, auth pages and design system"
blocking:
  - "#45 [Launch] End-to-end smoke path"
  - "#73 [Spec] Launch, security and Azure removal"
---

# [Web] Workflow canvas, runs and approvals

> Generated from GitHub issue [#38](https://github.com/Rajnish-J/ADLC/issues/38). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a workflow author, I want a canvas and run view so that I can design workflows and approve steps.

## Acceptance criteria

- [x] Read-only canvas renders nodes and edges from a spec.
- [x] Edit mode adds, connects and configures nodes (agent, harness, skills, condition, gate).
- [x] Run detail shows steps, timeline, events and evaluations.
- [x] Approve and reject work from the web.
- [x] A prototype is approved before edit mode is built.
- [x] E2E covers opening a run and approving a step.

## Notes

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

This is a prototype ticket. Reference: legacy `workflow/` pages and `packages/core/src/runtime/canvas`.
