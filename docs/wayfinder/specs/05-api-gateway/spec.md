---
issue: 68
title: "[Spec] API gateway"
url: https://github.com/Rajnish-J/ADLC/issues/68
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#7 [Data] Agents, skills, workflows and runs schema"
  - "#15 [Auth] RBAC enforcement"
  - "#18 [AI] Chat persistence and embeddings-backed memory search"
  - "#51 [Data] Stories, tasks, boards and activity schema"
blocking: []
---

# [Spec] API gateway

> Generated from GitHub issue [#68](https://github.com/Rajnish-J/ADLC/issues/68). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a client, I want one versioned gateway so that the web app and the extension talk to the same API.

## Goal

Provide one versioned gateway so the web app and the VS Code extension share authentication, validation, errors and live events.

## In scope

- gateway skeleton, identity middleware and SSE bus
- projects and members
- stories, tasks and boards
- memory
- catalog
- runs and approvals
- profile, settings and org

## Out of scope

- GraphQL or a second API surface
- public third-party API keys
- legacy v1 routes

## Specification

### Conventions

Base path `/api/v1`. Every request validates with `packages/contracts`. Errors use one envelope with code, message and details. Permissions are checked in services. `GET /healthz` reports database and orchestrator reachability.

### Identity

The hook accepts a PAT, a signed session bearer or the dev bypass. `authMethod` and client kind are recorded for audit.

### Events

An in-process bus feeds `GET /api/v1/events` over SSE. Events are scoped to projects the caller can see. Heartbeats keep proxies from closing the stream.

### Facades

Catalog and run routes call the orchestrator with the shared token and user id. Orchestrator errors map to the shared HTTP errors.

## Acceptance criteria

- [x] Every endpoint validates with `packages/contracts`.
- [x] Permissions are enforced in services.
- [x] Errors use one envelope.
- [x] SSE delivers to authorized subscribers only.

## Tasks

- [x] #19 [API] Gateway skeleton, identity middleware and SSE bus
- [x] #20 [API] Projects and members endpoints
- [x] #21 [API] Stories, tasks and boards endpoints
- [x] #22 [API] Memory endpoints
- [x] #23 [API] Catalog endpoints
- [x] #24 [API] Runs, approvals and SSE
- [x] #25 [API] Profile, settings and org endpoints

## Risks and open questions

- Two-directional gateway and orchestrator calls need one shared token.
- SSE fan-out must not leak events across projects.
