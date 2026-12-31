---
issue: 18
title: "[AI] Chat persistence and embeddings-backed memory search"
url: https://github.com/Rajnish-J/ADLC/issues/18
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#67 [Spec] AI assistants and model provider"
blocked_by:
  - "#8 [Data] Memory, embeddings and repository mirror schema"
  - "#52 [AI] Provider-agnostic OpenAI-compatible model client"
blocking:
  - "#22 [API] Memory endpoints"
  - "#68 [Spec] API gateway"
---

# [AI] Chat persistence and embeddings-backed memory search

> Generated from GitHub issue [#18](https://github.com/Rajnish-J/ADLC/issues/18). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a user, I want chat history and semantic memory search so that assistants remember context and memory results are relevant.

## Acceptance criteria

- [x] Tables and contracts for chat sessions and messages.
- [x] Memory search uses pgvector when embeddings are configured and keyword search otherwise.
- [x] A reindex command embeds existing memory items in batches.
- [x] Search results include score and source.
- [x] Tests cover both search modes and the reindex job.

## Notes

Reference: legacy `apps/api/src/db/chatSchema.ts`, `embeddingSchema.ts`, `memoryRoutes.ts`.
