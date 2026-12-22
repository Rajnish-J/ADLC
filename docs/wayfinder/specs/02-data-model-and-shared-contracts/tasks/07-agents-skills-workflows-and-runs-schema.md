---
issue: 7
title: "[Data] Agents, skills, workflows and runs schema"
url: https://github.com/Rajnish-J/ADLC/issues/7
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#65 [Spec] Data model and shared contracts"
blocked_by:
  - "#6 [Data] Identity, org, project and membership schema"
blocking:
  - "#23 [API] Catalog endpoints"
  - "#24 [API] Runs, approvals and SSE"
  - "#27 [Orchestrator] FastAPI service skeleton and schema parity"
  - "#31 [Orchestrator] Catalog ownership"
  - "#41 [Repo] Code editing, commit, branch and catalog import"
  - "#43 [Extension] Agent and skill discovery plus catalog sync"
  - "#68 [Spec] API gateway"
  - "#71 [Spec] GitHub repository integration"
---

# [Data] Agents, skills, workflows and runs schema

> Generated from GitHub issue [#7](https://github.com/Rajnish-J/ADLC/issues/7). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a backend engineer, I want the agent, skill, workflow and run schema plus contracts so that the catalog and the orchestrator share one model.

## Acceptance criteria

- [x] Tables: `agents`, `skills`, `project_agents`, `workflows`, `runs`, `run_steps`, `step_assignments`, `run_events`, `run_evaluations`, `run_changes`, `run_feedback`.
- [x] Workflows store a JSON spec snapshot; runs store driver, origin, status and timestamps.
- [x] `step_assignments` supports pending, delivered, submitted and cancelled.
- [x] The `orchestrator` schema is reserved for LangGraph checkpoints.
- [x] Contracts export workflow spec types, run DTOs and event types.
- [x] A documented parity table maps each table to its Python mirror.
- [x] `db:seed` creates any catalog defaults needed by the web app (moved from #4).

## Notes

Reference: legacy schema tables for agents/workflows/runs and `packages/core/src/runtime/spec.ts`, `packages/contracts/src/work.ts`, `runRecords.ts`.
