---
issue: 9
title: "[Auth] Decide identity linking and session model"
url: https://github.com/Rajnish-J/ADLC/issues/9
state: open
labels: [wayfinder:grilling]
assignees: []
parent: "#66 [Spec] Authentication and identity"
blocked_by:
  - "#6 [Data] Identity, org, project and membership schema"
blocking:
  - "#10 [Auth] Google OAuth sign-in"
  - "#11 [Auth] GitHub OAuth sign-in"
  - "#12 [Auth] BFF sessions and API bearer verification"
---

# [Auth] Decide identity linking and session model

> Generated from GitHub issue [#9](https://github.com/Rajnish-J/ADLC/issues/9). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Question

How do Google and GitHub identities map to one platform user, and how is a session carried between the Next.js app and the Fastify API?

## Decision to lock

- One user may link N OAuth identities (Google, GitHub).
- Email matching on first sign-in, including unverified-email handling and duplicate-email rejection.
- Session transport: encrypted httpOnly cookie at the web edge, short-lived signed bearer to the API. Document rotation, expiry and revocation.
- Extension uses a personal access token, never an OAuth token.
- Dev bypass is env-gated and refused in production.
- Account deletion and unlinking rules.

## Acceptance criteria

- [ ] An ADR in `v2/docs/adr/` records the decision.
- [ ] The ADR covers linking, duplicate emails, unverified emails, session lifetime, CSRF and cookie flags.
- [ ] Tickets AUT-2 through AUT-6 reference the ADR and need no further identity decisions.
- [ ] Security review signs off on the model.

## Notes

This is HITL: resolve with the repo owner in conversation. Do not invent the human's side.
