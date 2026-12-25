---
issue: 71
title: "[Spec] GitHub repository integration"
url: https://github.com/Rajnish-J/ADLC/issues/71
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#7 [Data] Agents, skills, workflows and runs schema"
  - "#8 [Data] Memory, embeddings and repository mirror schema"
  - "#14 [Auth] Personal access tokens for the extension"
  - "#15 [Auth] RBAC enforcement"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
  - "#49 [Research] GitHub auth and token strategy"
blocking: []
---

# [Spec] GitHub repository integration

> Generated from GitHub issue [#71](https://github.com/Rajnish-J/ADLC/issues/71). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a developer, I want GitHub repository integration so that I can link a repo, browse the code and commit a small change from the platform.

## Goal

Let a project link a GitHub repository, mirror its code in Postgres, browse it and commit a small change without a local checkout.

## In scope

- GitHub-only provider core
- token vault and URL parsing
- shallow git mirror and ignore filtering
- branch indexing and blob deduplication
- drafts, diff, commit and branch creation
- agent and skill import from repository files
- repository endpoints in the API gateway

## Out of scope

- Azure Repos or ADO work items
- full git history
- pull request creation
- merge conflict resolution beyond flagging

## Specification

### Provider

Accept `github.com/<owner>/<repo>` URLs and reject other hosts. Validate a token against GitHub before saving and encrypt it with AES-256-GCM. A token may cover one or many owners.

### Mirror

Run `ls-remote` and a shallow fetch into a temporary bare repository, then delete it. Apply nested `.gitignore`. Never store `node_modules/`, `.git/`, secrets or binaries. Store text files up to the configured limit and deduplicate blobs by git SHA across branches.

### Editing

Save a draft against the base blob SHA. If the branch moved, flag a conflict instead of overwriting. Commit with the user as author and push to the viewed branch. Create a branch from the current one.

### Import

Import agents and skills from `.claude/agents`, `.claude/skills/*/SKILL.md`, `.github/agents`, `AGENTS.md`, `agent.yaml` and Cursor rules, using the shared discovery parsers.

## Acceptance criteria

- [x] Only github.com URLs are accepted.
- [x] Tokens are validated before save and encrypted at rest.
- [x] No Azure Repos code or fields remain.
- [x] Conflicting drafts are flagged, not overwritten.

## Tasks

- [x] #40 [Repo] GitHub provider core
- [x] #26 [API] Repository endpoints (GitHub only)
- [x] #41 [Repo] Code editing, commit, branch and catalog import

## Risks and open questions

- Very large branches are refused after `.gitignore` filtering.
- Git must be available on the API host.
