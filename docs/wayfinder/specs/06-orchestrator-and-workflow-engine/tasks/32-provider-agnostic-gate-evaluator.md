---
issue: 32
title: "[Orchestrator] Provider-agnostic gate evaluator"
url: https://github.com/Rajnish-J/ADLC/issues/32
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#69 [Spec] Orchestrator and workflow engine"
blocked_by:
  - "#29 [Orchestrator] Run lifecycle with durable checkpoints"
  - "#52 [AI] Provider-agnostic OpenAI-compatible model client"
blocking: []
---

# [Orchestrator] Provider-agnostic gate evaluator

> Generated from GitHub issue [#32](https://github.com/Rajnish-J/ADLC/issues/32). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As an owner, I want gates evaluated by the configured AI provider so that quality thresholds still block bad steps without Azure.

## Acceptance criteria

- [x] A gate builds a dataset from a step's output and calls the AI client as judge.
- [x] Required and advisory evaluators are supported with thresholds.
- [x] Fail-closed policy is configurable and documented.
- [x] Verdicts are stored in `run_evaluations` with score, threshold and reason.
- [x] No Foundry import or Azure env var remains.
- [x] Tests cover pass, fail, advisory and missing-config paths.

## Notes

Reference: legacy `app/gates/`, `packages/core/src/eval/`. Replace Foundry with the AI client.
