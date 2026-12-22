---
issue: 4
title: "[Foundation] Drizzle migration and seed harness"
url: https://github.com/Rajnish-J/ADLC/issues/4
state: open
labels: [wayfinder:task]
assignees: []
parent: "#64 [Spec] Foundation and developer platform"
blocked_by:
  - "#3 [Foundation] Local dev stack, env loading and scripts"
blocking:
  - "#6 [Data] Identity, org, project and membership schema"
  - "#27 [Orchestrator] FastAPI service skeleton and schema parity"
  - "#65 [Spec] Data model and shared contracts"
---

# [Foundation] Drizzle migration and seed harness

> Generated from GitHub issue [#4](https://github.com/Rajnish-J/ADLC/issues/4). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want repeatable migrations and seed data so that every environment starts from the same schema and demo state.

## Acceptance criteria

- [ ] Drizzle Kit config and a versioned `migrations/` directory under `apps/api`.
- [ ] `db:migrate` applies pending migrations and is safe to re-run.
- [ ] `db:seed` is idempotent: one organization, an org admin, two demo users and one demo project.
- [ ] Seed creates any catalog defaults needed by the web app.
- [ ] CI runs migrations and seed against a throwaway Postgres.
- [ ] Migration tests assert the expected tables and enums exist.

## Notes

Reference: legacy `apps/api/src/db/migrate.ts`, `seed.ts`, `schema.ts`.
