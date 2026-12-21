---
issue: 57
title: "[Epic] API gateway"
url: https://github.com/Rajnish-J/ADLC/issues/57
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#55 [Epic] Authentication and identity"
  - "#54 [Epic] Data model and shared contracts"
blocking:
  - "#59 [Epic] Web application"
  - "#61 [Epic] VS Code extension"
  - "#62 [Epic] Launch, security and Azure removal"
---

# [Epic] API gateway

> Generated from GitHub issue [#57](https://github.com/Rajnish-J/ADLC/issues/57). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a client, I want one versioned gateway so that the web app and the extension talk to the same API.

## Scope

- gateway skeleton, identity middleware and SSE
- projects and members
- stories, tasks and boards
- memory
- catalog
- runs and approvals
- profile, settings and org
- GitHub repository endpoints

## Spec

- [ ] #68

## Child tickets

- [ ] #19 [API] Gateway skeleton, identity middleware and SSE bus
- [ ] #20 [API] Projects and members endpoints
- [ ] #21 [API] Stories, tasks and boards endpoints
- [ ] #22 [API] Memory endpoints
- [ ] #23 [API] Catalog endpoints
- [ ] #24 [API] Runs, approvals and SSE
- [ ] #25 [API] Profile, settings and org endpoints
- [ ] #26 [API] Repository endpoints (GitHub only)

## Acceptance criteria

- [ ] Every endpoint validates with `packages/contracts`.
- [ ] Permissions are enforced in services.
- [ ] Errors use one envelope.
- [ ] SSE delivers to authorized subscribers only.

## Definition of done

All child tickets are closed and the map definition of done is met.
