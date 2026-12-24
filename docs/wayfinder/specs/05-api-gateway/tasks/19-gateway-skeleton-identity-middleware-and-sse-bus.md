---
issue: 19
title: "[API] Gateway skeleton, identity middleware and SSE bus"
url: https://github.com/Rajnish-J/ADLC/issues/19
state: closed
labels: [wayfinder:task]
assignees: [Rajnish-J]
parent: "#68 [Spec] API gateway"
blocked_by:
  - "#6 [Data] Identity, org, project and membership schema"
  - "#12 [Auth] BFF sessions and API bearer verification"
blocking:
  - "#20 [API] Projects and members endpoints"
  - "#21 [API] Stories, tasks and boards endpoints"
  - "#22 [API] Memory endpoints"
  - "#23 [API] Catalog endpoints"
  - "#24 [API] Runs, approvals and SSE"
  - "#25 [API] Profile, settings and org endpoints"
  - "#26 [API] Repository endpoints (GitHub only)"
  - "#71 [Spec] GitHub repository integration"
---

# [API] Gateway skeleton, identity middleware and SSE bus

> Generated from GitHub issue [#19](https://github.com/Rajnish-J/ADLC/issues/19). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a client, I want a versioned gateway with consistent auth, errors and live events so that every surface talks to one API.

## Acceptance criteria

- [x] Fastify app with config, structured logging and a shared error envelope.
- [x] Identity hook supports PAT, session bearer and dev bypass.
- [x] In-process event bus and `GET /api/v1/events` SSE with project scoping.
- [x] `GET /healthz` reports database and orchestrator reachability.
- [x] Contract-first validation with `packages/contracts` schemas.
- [x] Tests cover auth, error mapping and SSE delivery.

## Notes

Reference: legacy `apps/api/src/app.ts`, `events.ts`, `http.ts`, `routes.ts`.
