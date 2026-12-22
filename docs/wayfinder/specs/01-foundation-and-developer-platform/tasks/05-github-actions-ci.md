---
issue: 5
title: "[Foundation] GitHub Actions CI"
url: https://github.com/Rajnish-J/ADLC/issues/5
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#64 [Spec] Foundation and developer platform"
blocked_by:
  - "#2 [Foundation] Scaffold the v2 monorepo and toolchain"
blocking: []
---

# [Foundation] GitHub Actions CI

> Generated from GitHub issue [#5](https://github.com/Rajnish-J/ADLC/issues/5). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a maintainer, I want GitHub Actions CI so that every change is linted, type-checked, tested and built without Azure Pipelines.

## Acceptance criteria

- [x] `.github/workflows/ci.yml` runs on pull requests and `main` for `v2/**`.
- [x] JS job: install, lint, typecheck, test, build for all workspaces.
- [x] Python job: `ruff check`, `ruff format --check`, `mypy`, `pytest`.
- [x] Postgres 16 + pgvector service for integration tests.
- [x] Caches npm and uv dependencies.
- [x] Branch protection notes documented in the README.

## Notes

Reference: legacy `azure-pipelines.yml` for the old stages; do not port Azure-specific steps.
