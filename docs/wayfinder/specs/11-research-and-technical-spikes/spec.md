---
issue: 74
title: "[Spec] Research and technical spikes"
url: https://github.com/Rajnish-J/ADLC/issues/74
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by: []
blocking: []
---

# [Spec] Research and technical spikes

> Generated from GitHub issue [#74](https://github.com/Rajnish-J/ADLC/issues/74). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a planner, I want the open technical questions answered so that auth and orchestration decisions are grounded in current documentation.

## Goal

Answer the open technical questions that block auth and orchestration so their implementation tickets start from verified facts.

## In scope

- GitHub authentication and token strategy
- LangGraph Postgres checkpointing
- OpenAI-compatible provider differences for chat, tools and embeddings

## Out of scope

- implementation changes
- vendor selection beyond GitHub and OpenAI-compatible APIs

## Specification

### GitHub auth

Compare OAuth App, GitHub App and fine-grained PAT for sign-in and repository access. Name minimal scopes for email versus repo read and write. Cover token lifetime, refresh, revocation, org restrictions and whether one connection covers multiple owners. Recommend a storage and encryption approach.

### LangGraph and providers

Cover `AsyncPostgresSaver` setup, migrations, schema ownership and cleanup. Document resume semantics after a crash and sweeper patterns. Compare OpenAI-compatible providers on tool calling, streaming and embedding dimensions, including known incompatibilities with Anthropic-compatible and local endpoints.

## Acceptance criteria

- [x] Both reports cite sources.
- [x] Auth and orchestration tickets can proceed without further research.
- [x] No code changes are made by the research itself.

## Tasks

- [x] #49 [Research] GitHub auth and token strategy
- [x] #50 [Research] LangGraph Postgres checkpointing and OpenAI-compatible providers

## Risks and open questions

- Provider behavior changes; date the findings and re-check at build time.
