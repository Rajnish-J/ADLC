---
issue: 8
title: "[Data] Memory, embeddings and repository mirror schema"
url: https://github.com/Rajnish-J/ADLC/issues/8
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#65 [Spec] Data model and shared contracts"
blocked_by:
  - "#6 [Data] Identity, org, project and membership schema"
blocking:
  - "#18 [AI] Chat persistence and embeddings-backed memory search"
  - "#22 [API] Memory endpoints"
  - "#26 [API] Repository endpoints (GitHub only)"
  - "#40 [Repo] GitHub provider core"
  - "#67 [Spec] AI assistants and model provider"
  - "#71 [Spec] GitHub repository integration"
---

# [Data] Memory, embeddings and repository mirror schema

> Generated from GitHub issue [#8](https://github.com/Rajnish-J/ADLC/issues/8). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a backend engineer, I want memory, embedding and repository mirror tables so that memory search and GitHub code browsing have durable storage.

## Acceptance criteria

- [x] Tables: `memory_items` (scope, kind, status, source, embedding vector), `project_repositories`, `repo_branches`, `repo_blobs`, `repo_files`, `repo_file_drafts`, `repo_syncs`, `git_connections`.
- [x] `git_connections.provider` is `github` only; tokens are encrypted at rest.
- [x] File rows store blob SHA, path, size and text content; binaries are listed but not stored.
- [x] Drafts track base blob SHA and conflict state.
- [x] pgvector column dimension is configurable and documented.
- [x] Contracts export memory and repo DTOs; tests cover enums and indexes.

## Notes

Reference: legacy schema `memoryItems`, `projectRepositories`, `repoBranches`, `repoBlobs`, `repoFiles`, `repoFileDrafts`, `repoSyncs`, `gitConnections`.
