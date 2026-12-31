---
issue: 29
title: "[Orchestrator] Run lifecycle with durable checkpoints"
url: https://github.com/Rajnish-J/ADLC/issues/29
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#69 [Spec] Orchestrator and workflow engine"
blocked_by:
  - "#28 [Orchestrator] Workflow spec models, validation and LangGraph compiler"
  - "#50 [Research] LangGraph Postgres checkpointing and OpenAI-compatible providers"
blocking:
  - "#30 [Orchestrator] Harness assignment protocol"
  - "#32 [Orchestrator] Provider-agnostic gate evaluator"
  - "#38 [Web] Workflow canvas, runs and approvals"
  - "#45 [Launch] End-to-end smoke path"
  - "#70 [Spec] Web application"
---

# [Orchestrator] Run lifecycle with durable checkpoints

> Generated from GitHub issue [#29](https://github.com/Rajnish-J/ADLC/issues/29). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As an operator, I want durable run lifecycles so that a run survives a restart and can be resumed or swept.

## Acceptance criteria

- [x] Request, claim, cancel, approve and reject transitions.
- [x] `AsyncPostgresSaver` checkpoints in the `orchestrator` schema.
- [x] On restart, paused runs resume and mid-step deaths are marked failed once.
- [x] A sweeper recovers orphaned runs and expires stale requests.
- [x] Terminal state deletes checkpoints; history stays in run tables.
- [x] Tests cover resume, cancel and sweeper behavior.

## Notes

Reference: legacy `app/engine/runner.py`, `sweeper.py`, ADR 0004. Depends on #50.
