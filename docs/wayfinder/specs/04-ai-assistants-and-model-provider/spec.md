---
issue: 67
title: "[Spec] AI assistants and model provider"
url: https://github.com/Rajnish-J/ADLC/issues/67
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#8 [Data] Memory, embeddings and repository mirror schema"
  - "#15 [Auth] RBAC enforcement"
  - "#50 [Research] LangGraph Postgres checkpointing and OpenAI-compatible providers"
blocking: []
---

# [Spec] AI assistants and model provider

> Generated from GitHub issue [#67](https://github.com/Rajnish-J/ADLC/issues/67). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a user, I want provider-agnostic assistants so that chat, memory search and quality gates work with any OpenAI-compatible model.

## Goal

Provide one provider-agnostic AI layer so chat, memory search and quality gates work with any OpenAI-compatible model and never depend on Azure.

## In scope

- OpenAI-compatible client and configuration
- model list and model picker
- specialist assistants with tools, drafts and approvals
- chat session persistence
- embeddings-backed memory search

## Out of scope

- model fine-tuning
- provider-specific proprietary APIs
- autonomous background agents

## Specification

### Configuration

`AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL`, `AI_EMBEDDING_MODEL` and `AI_CONTEXT_WINDOW`. Without them the AI surfaces show a clear not-configured state.

### Client

One client supports streaming, tool calls and embeddings. Chat, memory and the gate all use it. A model-list endpoint powers the picker.

### Assistants

Assistants: default, workflows, projects, agents, skills, stories, memory, runs, portfolio and repos. Tools are filtered by the caller permissions. New artifacts are drafted first and created only after Review and submit. Mutations require a signed Approve or Reject card. Every change is audited.

### Chat and memory

Chat sessions and messages are persisted. Memory search uses pgvector when embeddings are configured and keyword search otherwise. Results include score and source.

## Acceptance criteria

- [x] No Azure env var or SDK is imported.
- [x] Chat streams and calls tools against a fake provider in tests.
- [x] Memory search works with and without embeddings.
- [x] Assistants cannot bypass approval cards.

## Tasks

- [x] #52 [AI] Provider-agnostic OpenAI-compatible model client
- [x] #17 [AI] Specialist assistant framework
- [x] #18 [AI] Chat persistence and embeddings-backed memory search

## Risks and open questions

- Provider differences in tool-call formats; keep an adapter layer.
- Embedding dimensions differ by model; document the migration path.
