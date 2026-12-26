---
issue: 64
title: "[Spec] Foundation and developer platform"
url: https://github.com/Rajnish-J/ADLC/issues/64
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by: []
blocking: []
---

# [Spec] Foundation and developer platform

> Generated from GitHub issue [#64](https://github.com/Rajnish-J/ADLC/issues/64). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a platform engineer, I want a reproducible foundation so that every service builds, runs and tests the same way.

## Goal

Define the reproducible v2 foundation: the workspace layout, local dependencies, database lifecycle and CI, so every later feature starts from a working baseline.

## In scope

- npm-workspaces monorepo under `v2/`
- shared TypeScript, ESLint and Prettier configuration
- hosted Postgres + pgvector for development, through `DATABASE_URL`
- environment loading shared by API, web and orchestrator
- Drizzle migrations and idempotent seed
- GitHub Actions CI for JS and Python

## Out of scope

- production deployment and release packaging
- marketplace publishing
- load or performance testing

## Specification

### Layout

`v2/apps/api`, `v2/apps/web`, `v2/apps/extension`, `v2/services/orchestrator`, `v2/packages/contracts`, `v2/packages/core`.

### Toolchain

Node 20+ with npm workspaces. TypeScript strict. One base tsconfig extended by every package. ESLint and Prettier at the root. Python 3.12 with uv, ruff and mypy for the orchestrator.

### Environment

One `.env.example` lists database, auth, AI, repo vault, orchestrator token and web URL. Real environment variables win over `.env`. Missing required values fail fast with a readable message.

### Database

Development uses a hosted Postgres with pgvector, set in `DATABASE_URL` on its direct host, not a connection pooler. Docker Compose (Postgres 16 with pgvector on `127.0.0.1:5432`) is an optional fallback. Docker and Docker Desktop are not used without the owner's permission. Drizzle Kit owns migrations. Seed creates one organization, an org admin, two demo users and one demo project, and is safe to run twice.

### CI

GitHub Actions runs lint, typecheck, test and build for JS, and ruff, mypy and pytest for Python, with a Postgres service. Path filters target `v2/**`.

## Acceptance criteria

- [x] A fresh clone installs, migrates, seeds and runs every service.
- [x] CI is green on a clean pull request.
- [x] Migrations and seed are idempotent.
- [x] No file under `v2/` imports the legacy tree.

## Tasks

- [x] #2 [Foundation] Scaffold the v2 monorepo and toolchain
- [x] #3 [Foundation] Local dev stack, env loading and scripts
- [x] #4 [Foundation] Drizzle migration and seed harness
- [x] #5 [Foundation] GitHub Actions CI

## Risks and open questions

- The hosted database must offer pgvector, and needs a network connection.
- Windows path and line-ending differences in the seed and migration runners.
