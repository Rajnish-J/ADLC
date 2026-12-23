---
issue: 2
title: "[Foundation] Scaffold the v2 monorepo and toolchain"
url: https://github.com/Rajnish-J/ADLC/issues/2
state: closed
labels: [wayfinder:task]
assignees: [Rajnish-J]
parent: "#64 [Spec] Foundation and developer platform"
blocked_by: []
blocking:
  - "#3 [Foundation] Local dev stack, env loading and scripts"
  - "#5 [Foundation] GitHub Actions CI"
  - "#42 [Extension] Extension skeleton and platform PAT sign-in"
  - "#47 [Launch] Documentation and ADRs"
  - "#52 [AI] Provider-agnostic OpenAI-compatible model client"
---

# [Foundation] Scaffold the v2 monorepo and toolchain

> Generated from GitHub issue [#2](https://github.com/Rajnish-J/ADLC/issues/2). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a platform engineer, I want a clean v2 workspace with shared tooling so that every package builds the same way without inheriting v1 code.

## Acceptance criteria

- [x] `v2/` contains `apps/api`, `apps/web`, `apps/extension`, `packages/core`, `packages/contracts`, `services/orchestrator`.
- [x] Root `package.json` uses npm workspaces; Node 20+ is pinned in `.nvmrc` and `engines`.
- [x] Shared `tsconfig.base.json`, ESLint, Prettier, `.editorconfig` and `.gitignore`.
- [x] Root scripts: `typecheck`, `lint`, `test`, `build`.
- [x] No file under `v2/` imports from the legacy `apps/`, `packages/`, `services/` or `spike/` trees.
- [x] `npm install` and `npm run typecheck` pass from a clean checkout.

## Notes

Reference: legacy root `package.json`, `apps/*/tsconfig.json`, extension esbuild config.
