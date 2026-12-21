---
issue: 28
title: "[Orchestrator] Workflow spec models, validation and LangGraph compiler"
url: https://github.com/Rajnish-J/ADLC/issues/28
state: open
labels: [wayfinder:task]
assignees: []
parent: "#58 [Epic] Orchestrator and workflow engine"
blocked_by:
  - "#27 [Orchestrator] FastAPI service skeleton and schema parity"
blocking:
  - "#29 [Orchestrator] Run lifecycle with durable checkpoints"
---

# [Orchestrator] Workflow spec models, validation and LangGraph compiler

> Generated from GitHub issue [#28](https://github.com/Rajnish-J/ADLC/issues/28). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a workflow author, I want spec validation and a LangGraph compiler so that every node I build runs as a real graph node.

## Acceptance criteria

- [ ] Pydantic models match `packages/core` workflow spec types.
- [ ] Validation rejects unknown nodes, dangling edges, bad conditions and missing agents.
- [ ] Compiler emits a `StateGraph` with conditional edges and native cycles.
- [ ] Agent nodes expand to request/approve/execute with side-effect-free replay.
- [ ] Shared fixtures are used by TS and Python tests.
- [ ] Tests cover branching, loops and parallel branches.

## Notes

Reference: legacy `services/orchestrator/app/engine/compiler.py`, `packages/core/src/runtime/spec.ts`.
