---
issue: 58
title: "[Epic] Orchestrator and workflow engine"
url: https://github.com/Rajnish-J/ADLC/issues/58
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#63 [Epic] Research and technical spikes"
  - "#54 [Epic] Data model and shared contracts"
blocking:
  - "#59 [Epic] Web application"
  - "#61 [Epic] VS Code extension"
  - "#62 [Epic] Launch, security and Azure removal"
---

# [Epic] Orchestrator and workflow engine

> Generated from GitHub issue [#58](https://github.com/Rajnish-J/ADLC/issues/58). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As an operator, I want a durable orchestration engine so that governed workflow runs survive restarts and can be approved from the web.

## Scope

- FastAPI skeleton and schema parity
- workflow spec models and LangGraph compiler
- run lifecycle with checkpoints
- harness assignment protocol
- catalog ownership
- provider-agnostic gate evaluator

## Spec

- [ ] #69

## Child tickets

- [ ] #27 [Orchestrator] FastAPI service skeleton and schema parity
- [ ] #28 [Orchestrator] Workflow spec models, validation and LangGraph compiler
- [ ] #29 [Orchestrator] Run lifecycle with durable checkpoints
- [ ] #30 [Orchestrator] Harness assignment protocol
- [ ] #31 [Orchestrator] Catalog ownership
- [ ] #32 [Orchestrator] Provider-agnostic gate evaluator

## Acceptance criteria

- [ ] A run survives an orchestrator restart.
- [ ] Every node runs as a real LangGraph node.
- [ ] Per-step harness pinning works.
- [ ] Gate verdicts are stored without Foundry.

## Definition of done

All child tickets are closed and the map definition of done is met.
