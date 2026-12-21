---
issue: 54
title: "[Epic] Data model and shared contracts"
url: https://github.com/Rajnish-J/ADLC/issues/54
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#53 [Epic] Foundation and developer platform"
blocking:
  - "#55 [Epic] Authentication and identity"
  - "#57 [Epic] API gateway"
  - "#58 [Epic] Orchestrator and workflow engine"
  - "#60 [Epic] GitHub repository integration"
---

# [Epic] Data model and shared contracts

> Generated from GitHub issue [#54](https://github.com/Rajnish-J/ADLC/issues/54). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a backend engineer, I want one data model and one contract package so that every surface agrees on identity, work, catalog and repository data.

## Scope

- identity, org, project and membership schema
- stories, tasks, boards, activity and audit schema
- agents, skills, workflows and runs schema
- memory, embeddings and repository mirror schema

## Spec

- [ ] #65

## Child tickets

- [ ] #6 [Data] Identity, org, project and membership schema
- [ ] #51 [Data] Stories, tasks, boards and activity schema
- [ ] #7 [Data] Agents, skills, workflows and runs schema
- [ ] #8 [Data] Memory, embeddings and repository mirror schema

## Acceptance criteria

- [ ] All schemas migrate from empty to current.
- [ ] `packages/contracts` is the only source of DTOs and enums.
- [ ] The Python parity table is documented.
- [ ] Indexes cover the main board, my-stories and repo queries.

## Definition of done

All child tickets are closed and the map definition of done is met.
