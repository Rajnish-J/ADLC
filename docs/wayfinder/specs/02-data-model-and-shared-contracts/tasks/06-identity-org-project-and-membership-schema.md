---
issue: 6
title: "[Data] Identity, org, project and membership schema"
url: https://github.com/Rajnish-J/ADLC/issues/6
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#65 [Spec] Data model and shared contracts"
blocked_by:
  - "#4 [Foundation] Drizzle migration and seed harness"
blocking:
  - "#7 [Data] Agents, skills, workflows and runs schema"
  - "#8 [Data] Memory, embeddings and repository mirror schema"
  - "#9 [Auth] Decide identity linking and session model"
  - "#15 [Auth] RBAC enforcement"
  - "#17 [AI] Specialist assistant framework"
  - "#19 [API] Gateway skeleton, identity middleware and SSE bus"
  - "#25 [API] Profile, settings and org endpoints"
  - "#51 [Data] Stories, tasks, boards and activity schema"
---

# [Data] Identity, org, project and membership schema

> Generated from GitHub issue [#6](https://github.com/Rajnish-J/ADLC/issues/6). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a backend engineer, I want the identity, organization, project and membership schema plus contracts so that every later feature has one source of truth.

## Acceptance criteria

- [x] Tables: `organizations`, `users`, `oauth_identities` (provider, provider_account_id, email, user_id), `project_members`.
- [x] `users` has unique lowercase email, display name, avatar URL, org role.
- [x] `projects` has key, name, description, settings JSON, archived_at.
- [x] Enums: `org_role` (org_admin, member), `project_role` (owner, lead, developer, viewer).
- [x] `packages/contracts` exports `Me`, `User`, `Project`, `Member`, role unions and Zod schemas.
- [x] Indexes support lookup by email and by project membership.
- [x] Migration tests and contract tests pass.

## Notes

Reference: legacy `apps/api/src/db/schema.ts` (organizations, users, projects, project_members) and `packages/contracts/src/rbac.ts`.
