---
issue: 66
title: "[Spec] Authentication and identity"
url: https://github.com/Rajnish-J/ADLC/issues/66
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#49 [Research] GitHub auth and token strategy"
  - "#51 [Data] Stories, tasks, boards and activity schema"
blocking: []
---

# [Spec] Authentication and identity

> Generated from GitHub issue [#66](https://github.com/Rajnish-J/ADLC/issues/66). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a user, I want to sign in with Google or GitHub and have exactly the permissions my role allows so that access is secure and attributable.

## Goal

Let people sign in with Google or GitHub and act with exactly the permissions their role allows, with every change attributable.

## In scope

- identity linking and session model
- Google and GitHub OAuth
- BFF session cookie and API bearer verification
- env-gated dev bypass
- personal access tokens for the extension
- RBAC permission matrix
- append-only audit log

## Out of scope

- Microsoft, Entra or Azure sign-in
- enterprise SSO, SAML or SCIM
- password authentication

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### Identity linking

One platform user may link a Google identity and a GitHub identity. First sign-in matches on verified email; a conflicting or unverified email is rejected. Unlinking is allowed only when another identity remains.

### Sessions

The Next.js BFF sets an encrypted, httpOnly, sameSite cookie and forwards a short-lived signed bearer to the Fastify API. Rotation happens on privilege change. Sign-out clears the cookie and revokes the session. Mutations require CSRF protection.

### Dev bypass

`AUTH_MODE=dev` selects a seeded user. Boot fails if `NODE_ENV=production`.

### Personal access tokens

Tokens use the `sdlc_pat_` prefix, are hashed at rest and shown once. A token cannot list or mint other tokens and may revoke itself. Expiry and last use are recorded.

### RBAC

A shared matrix covers org_admin, owner, lead, developer and viewer. Services call `can()`; the web hides or disables forbidden controls.

### Audit

Every auth, member, story, workflow, run and repository mutation writes actor, action, target, before and after, client and timestamp. Entries are never edited or deleted.

## Acceptance criteria

- [ ] Both providers sign in end to end.
- [x] Sessions survive normal navigation and expire safely.
- [x] RBAC is enforced in services, not only routes.
- [x] Auth and admin actions appear in the audit log.
- [x] No Microsoft, Entra or Azure auth code remains.

## Tasks

- [x] #9 [Auth] Decide identity linking and session model
- [x] #10 [Auth] Google OAuth sign-in
- [x] #11 [Auth] GitHub OAuth sign-in
- [x] #12 [Auth] BFF sessions and API bearer verification
- [x] #13 [Auth] Env-gated dev bypass
- [x] #14 [Auth] Personal access tokens for the extension
- [x] #15 [Auth] RBAC enforcement
- [x] #16 [Auth] Audit log

## Risks and open questions

- GitHub may hide the primary email; the API must fetch verified emails.
- Session key rotation needs a documented operational procedure.
