---
issue: 50
title: "[Research] LangGraph Postgres checkpointing and OpenAI-compatible providers"
url: https://github.com/Rajnish-J/ADLC/issues/50
state: closed
labels: [wayfinder:research]
assignees: []
parent: "#74 [Spec] Research and technical spikes"
blocked_by: []
blocking:
  - "#29 [Orchestrator] Run lifecycle with durable checkpoints"
  - "#52 [AI] Provider-agnostic OpenAI-compatible model client"
  - "#67 [Spec] AI assistants and model provider"
---

# [Research] LangGraph Postgres checkpointing and OpenAI-compatible providers

> Generated from GitHub issue [#50](https://github.com/Rajnish-J/ADLC/issues/50). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Research

How should LangGraph checkpoints be stored in Postgres, and what differs between OpenAI-compatible providers for chat, tools and embeddings?

## Questions

- `AsyncPostgresSaver` setup, migrations, schema ownership and cleanup.
- Resume semantics after a process crash; sweeper patterns.
- Provider differences for tool calling, streaming and embedding dimensions.
- Known incompatibilities with Anthropic-compatible and local (Ollama) endpoints.

## Acceptance criteria

- [x] A short report with a recommended checkpoint setup and provider matrix.
- [x] It names the exact config and any migration needed.
- [x] It unblocks #29 and #52.
- [x] Sources are cited.

## Notes

Research ticket: AFK, external docs required. Do not change code.
