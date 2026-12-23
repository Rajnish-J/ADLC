---
issue: 27
title: "[Orchestrator] FastAPI service skeleton and schema parity"
url: https://github.com/Rajnish-J/ADLC/issues/27
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#69 [Spec] Orchestrator and workflow engine"
blocked_by:
  - "#4 [Foundation] Drizzle migration and seed harness"
  - "#7 [Data] Agents, skills, workflows and runs schema"
blocking:
  - "#28 [Orchestrator] Workflow spec models, validation and LangGraph compiler"
  - "#31 [Orchestrator] Catalog ownership"
---

# [Orchestrator] FastAPI service skeleton and schema parity

> Generated from GitHub issue [#27](https://github.com/Rajnish-J/ADLC/issues/27). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a platform engineer, I want a FastAPI orchestrator skeleton that mirrors the shared schema so that the gateway can delegate catalog and runs.

## Acceptance criteria

- [x] FastAPI app with health, config and shared-token auth.
- [x] SQLAlchemy Core mirrors for the tables it uses.
- [x] A parity test compares the Python mirror with the Drizzle schema.
- [x] Dockerfile and `dev:orchestrator` script.
- [x] Tests and lint pass under the CI Python job.

## Notes

Reference: legacy `services/orchestrator/app/`, ADR 0004.
