---
issue: 53
title: "[Epic] Foundation and developer platform"
url: https://github.com/Rajnish-J/ADLC/issues/53
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by: []
blocking:
  - "#54 [Epic] Data model and shared contracts"
  - "#56 [Epic] AI assistants and model provider"
---

# [Epic] Foundation and developer platform

> Generated from GitHub issue [#53](https://github.com/Rajnish-J/ADLC/issues/53). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a platform engineer, I want a reproducible foundation so that every service builds, runs and tests the same way.

## Scope

- npm-workspaces v2 tree
- local Docker stack and env loading
- Drizzle migrations and idempotent seed
- GitHub Actions CI

## Spec

- [ ] #64

## Child tickets

- [ ] #2 [Foundation] Scaffold the v2 monorepo and toolchain
- [ ] #3 [Foundation] Local dev stack, env loading and scripts
- [ ] #4 [Foundation] Drizzle migration and seed harness
- [ ] #5 [Foundation] GitHub Actions CI

## Acceptance criteria

- [ ] A fresh clone can install, migrate, seed and run every service.
- [ ] CI is green on a clean pull request.
- [ ] Migrations and seed are idempotent.
- [ ] No legacy tree is imported.

## Definition of done

All child tickets are closed and the map definition of done is met.
