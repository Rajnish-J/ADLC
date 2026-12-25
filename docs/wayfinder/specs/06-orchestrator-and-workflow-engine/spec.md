---
issue: 69
title: "[Spec] Orchestrator and workflow engine"
url: https://github.com/Rajnish-J/ADLC/issues/69
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#24 [API] Runs, approvals and SSE"
  - "#52 [AI] Provider-agnostic OpenAI-compatible model client"
blocking: []
---

# [Spec] Orchestrator and workflow engine

> Generated from GitHub issue [#69](https://github.com/Rajnish-J/ADLC/issues/69). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As an operator, I want a durable orchestration engine so that governed workflow runs survive restarts and can be approved from the web.

## Goal

Run governed workflows as durable LangGraph graphs on the server, with every agent step handed to the right VS Code harness and every wait checkpointed.

## In scope

- FastAPI service skeleton and schema parity
- workflow spec models and validation
- LangGraph compiler
- run lifecycle with Postgres checkpoints
- harness assignment protocol
- catalog ownership
- provider-agnostic gate evaluator

## Out of scope

- Foundry, Azure Durable Functions or Azure-hosted agents
- running workflow logic inside the editor
- a visual editor in the orchestrator

## Specification

### Service

Python 3.12, FastAPI, SQLAlchemy Core and psycopg. Shared-token auth on every gateway call. A parity test checks the Python table mirror against Drizzle.

### Spec and compiler

Pydantic models match `packages/core`. Validation rejects unknown nodes, dangling edges, bad conditions and missing agents. The compiler emits a `StateGraph` with conditional edges and native cycles. Agent nodes expand to request, approve and execute with side-effect-free replay.

### Lifecycle

Request, claim, cancel, approve and reject. `AsyncPostgresSaver` checkpoints into the `orchestrator` schema. A restart resumes paused runs; a sweeper recovers runs whose process died mid-step. Terminal state deletes checkpoints.

### Harness protocol

Steps may pin a harness. A run starts only if one online window has every required harness. Missing harnesses return 409. Handoff ends the current harness turn.

### Gate

The gate builds a dataset from a step output and calls the AI client as judge. Required and advisory evaluators have thresholds. Verdicts are stored in `run_evaluations`.

## Acceptance criteria

- [x] A run survives an orchestrator restart.
- [x] Every node runs as a real LangGraph node.
- [x] Per-step harness pinning works.
- [x] Gate verdicts are stored without Foundry.

## Tasks

- [x] #27 [Orchestrator] FastAPI service skeleton and schema parity
- [x] #28 [Orchestrator] Workflow spec models, validation and LangGraph compiler
- [x] #29 [Orchestrator] Run lifecycle with durable checkpoints
- [x] #30 [Orchestrator] Harness assignment protocol
- [x] #31 [Orchestrator] Catalog ownership
- [x] #32 [Orchestrator] Provider-agnostic gate evaluator

## Risks and open questions

- Shared cross-language fixtures are needed to keep TS and Python engines aligned.
- Parallel branch semantics follow LangGraph supersteps.
