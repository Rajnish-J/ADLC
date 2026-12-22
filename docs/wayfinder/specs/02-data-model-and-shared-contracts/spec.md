---
issue: 65
title: "[Spec] Data model and shared contracts"
url: https://github.com/Rajnish-J/ADLC/issues/65
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#4 [Foundation] Drizzle migration and seed harness"
blocking: []
---

# [Spec] Data model and shared contracts

> Generated from GitHub issue [#65](https://github.com/Rajnish-J/ADLC/issues/65). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a backend engineer, I want one data model and one contract package so that every surface agrees on identity, work, catalog and repository data.

## Goal

Define the canonical Postgres schema and the shared contract package so identity, work, catalog and repository data have one source of truth across TypeScript and Python.

## In scope

- identity, organization, project and membership tables
- stories, tasks, boards, activity and audit tables
- agents, skills, workflows and run tables
- memory, embeddings and repository mirror tables
- Zod contracts and TypeScript unions for every DTO

## Out of scope

- migration of legacy v1 data
- analytics or reporting tables
- organization billing tables

## Specification

### Identity and access

`organizations`, `users` with unique lowercase email and org role, `oauth_identities` keyed by provider and provider account id, and `project_members` with owner, lead, developer and viewer roles.

### Work tracking

`stories` with a per-project number, status, priority, assignee, labels and acceptance criteria. `story_tasks` are native children of a story and may link a GitHub issue. `project_boards` persist columns and order. `story_external_links` mirror GitHub issue links. `audit_log` is append-only.

### Catalog and runs

`agents`, `skills`, `project_agents`, `workflows`, `runs`, `run_steps`, `step_assignments`, `run_events`, `run_evaluations`, `run_changes` and `run_feedback`. The `orchestrator` schema is reserved for LangGraph checkpoints.

### Memory and repositories

`memory_items` with scope, kind, status, source and a pgvector embedding. Repository tables mirror GitHub: repositories, branches, blobs, files, drafts and syncs. `git_connections` is GitHub only and stores encrypted tokens.

### Contracts

`packages/contracts` exports every request and response schema, role union and event type. The API validates with these schemas. The orchestrator mirrors the tables and a parity test fails on drift.

## Acceptance criteria

- [x] All schemas migrate from empty to current.
- [x] `packages/contracts` is the only source of DTOs and enums.
- [x] The Python parity table is documented and tested.
- [x] Indexes cover board, my-stories and repository queries.

## Tasks

- [x] #6 [Data] Identity, org, project and membership schema
- [x] #51 [Data] Stories, tasks, boards and activity schema
- [x] #7 [Data] Agents, skills, workflows and runs schema
- [x] #8 [Data] Memory, embeddings and repository mirror schema

## Risks and open questions

- Embedding dimension changes require a migration and reindex.
- Two writers share one database; the parity test is the guard.
