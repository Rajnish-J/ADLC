---
issue: 56
title: "[Epic] AI assistants and model provider"
url: https://github.com/Rajnish-J/ADLC/issues/56
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#53 [Epic] Foundation and developer platform"
  - "#63 [Epic] Research and technical spikes"
blocking: []
---

# [Epic] AI assistants and model provider

> Generated from GitHub issue [#56](https://github.com/Rajnish-J/ADLC/issues/56). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a user, I want provider-agnostic assistants so that chat, memory search and quality gates work with any OpenAI-compatible model.

## Scope

- OpenAI-compatible model client and config
- specialist assistants with drafts and approvals
- chat persistence and embeddings-backed memory search

## Spec

- [ ] #67

## Child tickets

- [ ] #52 [AI] Provider-agnostic OpenAI-compatible model client
- [ ] #17 [AI] Specialist assistant framework
- [ ] #18 [AI] Chat persistence and embeddings-backed memory search

## Acceptance criteria

- [ ] No Azure env var or SDK is imported.
- [ ] Chat streams and calls tools against a fake provider in tests.
- [ ] Memory search works with and without embeddings.
- [ ] Assistants cannot bypass approval cards.

## Definition of done

All child tickets are closed and the map definition of done is met.
