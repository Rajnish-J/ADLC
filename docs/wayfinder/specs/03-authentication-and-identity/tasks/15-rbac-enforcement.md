---
issue: 15
title: "[Auth] RBAC enforcement"
url: https://github.com/Rajnish-J/ADLC/issues/15
state: closed
labels: [wayfinder:task]
assignees: [Rajnish-J]
parent: "#66 [Spec] Authentication and identity"
blocked_by:
  - "#6 [Data] Identity, org, project and membership schema"
  - "#12 [Auth] BFF sessions and API bearer verification"
blocking:
  - "#17 [AI] Specialist assistant framework"
  - "#20 [API] Projects and members endpoints"
  - "#21 [API] Stories, tasks and boards endpoints"
  - "#23 [API] Catalog endpoints"
  - "#24 [API] Runs, approvals and SSE"
  - "#26 [API] Repository endpoints (GitHub only)"
  - "#46 [Launch] Security review"
  - "#67 [Spec] AI assistants and model provider"
  - "#68 [Spec] API gateway"
  - "#71 [Spec] GitHub repository integration"
---

# [Auth] RBAC enforcement

> Generated from GitHub issue [#15](https://github.com/Rajnish-J/ADLC/issues/15). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As an admin, I want role-based permissions enforced server-side so that viewers cannot mutate and developers cannot administer.

## Acceptance criteria

- [x] A shared permission matrix covers org_admin, owner, lead, developer and viewer.
- [x] A `can()` helper is generated from the matrix and used by API services and web controls.
- [x] Every mutating service checks permission; route checks alone are insufficient.
- [x] 403 responses use the shared error contract.
- [x] Table-driven tests cover each role against each permission.
- [x] The web hides or disables controls the role cannot use.

## Notes

Reference: legacy `packages/contracts/src/rbac.ts` and `apps/api/src/access.ts`.
