---
issue: 3
title: "[Foundation] Local dev stack, env loading and scripts"
url: https://github.com/Rajnish-J/ADLC/issues/3
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#64 [Spec] Foundation and developer platform"
blocked_by:
  - "#2 [Foundation] Scaffold the v2 monorepo and toolchain"
blocking:
  - "#4 [Foundation] Drizzle migration and seed harness"
---

# [Foundation] Local dev stack, env loading and scripts

> Generated from GitHub issue [#3](https://github.com/Rajnish-J/ADLC/issues/3). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want one command to bring up local dependencies and load configuration so that I can run all services without manual setup.

## Acceptance criteria

- [x] `v2/docker-compose.yml` runs Postgres 16 with pgvector on `127.0.0.1:5432`.
- [x] `.env.example` lists every v2 variable: database, auth, AI, repo vault, orchestrator token, web URL.
- [x] One env loader shared by API, web and orchestrator; real environment wins over `.env`.
- [x] Root scripts: `db:up`, `db:down`, `db:migrate`, `db:seed`, `dev:api`, `dev:web`, `dev:orchestrator`.
- [x] README section explains the first-run sequence and ports.
- [x] A missing optional variable produces a clear startup error, not a crash loop.

## Notes

Reference: legacy `docker-compose.yml`, `apps/api/src/config.ts`, `.env.example`.
