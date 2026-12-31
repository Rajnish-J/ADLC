---
issue: 52
title: "[AI] Provider-agnostic OpenAI-compatible model client"
url: https://github.com/Rajnish-J/ADLC/issues/52
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#67 [Spec] AI assistants and model provider"
blocked_by:
  - "#2 [Foundation] Scaffold the v2 monorepo and toolchain"
  - "#50 [Research] LangGraph Postgres checkpointing and OpenAI-compatible providers"
blocking:
  - "#17 [AI] Specialist assistant framework"
  - "#18 [AI] Chat persistence and embeddings-backed memory search"
  - "#32 [Orchestrator] Provider-agnostic gate evaluator"
  - "#69 [Spec] Orchestrator and workflow engine"
---

# [AI] Provider-agnostic OpenAI-compatible model client

> Generated from GitHub issue [#52](https://github.com/Rajnish-J/ADLC/issues/52). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a platform engineer, I want one OpenAI-compatible client so that chat, memory and gates work with any supported provider and never mention Azure.

## Acceptance criteria

- [x] Config: `AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL`, `AI_EMBEDDING_MODEL`, `AI_CONTEXT_WINDOW`.
- [x] One client supports streaming and tool calls and is ready for use by chat, memory and the gate (wired in by #17, #18 and #32).
- [x] A model-list endpoint powers the model picker.
- [x] Missing config yields a clear AI-not-configured state, not a crash.
- [x] No Azure-specific env var or SDK is imported.
- [x] Tests run against a local fake OpenAI-compatible server.

## Notes

Reference: legacy `apps/api/src/ai/`, `apps/api/src/chat/` for behavior; replace `@ai-sdk/azure` with a provider-neutral client.
