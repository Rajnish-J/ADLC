# Identity and session model

## Overview

This settles how people sign in to v2 and how their session travels from the browser to the services. It is a
decision, not code: [ADR 0006](../../adr/0006-identity-linking-and-session-model.md) records it, so the sign-in,
session, dev-bypass and token issues (#10 to #14) can be built without reopening any identity question.

- Sub-issue: [#9 Decide identity linking and session model](https://github.com/Rajnish-J/ADLC/issues/9)
- Parent spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66). This work covers
  **only #9**. Google and GitHub sign-in (#10, #11), sessions (#12), the dev bypass (#13), personal access tokens
  (#14), RBAC (#15) and the audit log (#16) are still to do.
- Branch: `feat/identity-and-session-model`, PR to `develop` (linked in [DEVELOPMENT.md](../../DEVELOPMENT.md))

## What was built

### #9 Decide identity linking and session model (`e928674`, accepted in `8307893`)

The ADR was decided with the repo owner in conversation. A design-level security review was then run against it. It
signed off with changes. The owner made four further decisions from those findings, and the remaining findings
tightened the wording. The owner then signed off on the final text.

The ADR's main sections:

| Section | What it decides |
|---|---|
| Who owns what | The API alone owns users, identities and sessions; the web app stays without database access |
| Identities and linking | Identities keyed on provider account id; verified email only; sign-up by allowed domain or invitation; narrowed auto-linking; duplicate rejection; unlinking |
| OAuth flow | `arctic`, `state` and PKCE, the flow cookie, redirect and return-path rules |
| Web sessions | Database sessions with hashed ids; the `__Host-adlc_session` cookie and its flags; 7-day idle and 30-day absolute lifetime; rotation and revocation |
| API bearer | 5-minute EdDSA JWT with a live-session check; internal auth routes with their own audience; key rotation procedure |
| Orchestrator | No user token is ever forwarded; the API states the acting user and run |
| CSRF | `SameSite=Lax` plus one same-origin middleware for every non-GET request |
| Other clients and modes | Personal access tokens for the extension; the dev bypass and when it may run |
| Account deletion | Soft delete with the person's details scrubbed; audit rows stay attributable |

The issues #10 to #14 each got a comment that links the ADR and names the sections they need.

## Files changed

```
docs/adr/0006-identity-linking-and-session-model.md      new, the decision
docs/dev/identity-and-session-model/README.md            new, this page
docs/DEVELOPMENT.md                                      new row
docs/wayfinder/specs/03-authentication-and-identity/     mirror of the ticked #9 and #66 checkboxes
```

No code, schema, migration or configuration changes.

## Architecture and decisions

```mermaid
sequenceDiagram
    participant B as Browser
    participant W as Web app (BFF)
    participant P as Google / GitHub
    participant A as API
    participant O as Orchestrator
    B->>W: Sign in
    W->>P: OAuth (state + PKCE)
    P-->>W: Profile and verified email
    W->>A: Internal auth route (aud adlc-api-auth, 60 s)
    A-->>W: Session id (linking rules applied)
    W-->>B: __Host-adlc_session cookie
    B->>W: Request with cookie
    W->>A: Bearer (EdDSA, aud adlc-api, 5 min, sid)
    A->>A: Verify signature, check sid is live
    A->>O: ORCHESTRATOR_TOKEN + acting user + run id
```

Decisions the owner made:

| Topic | Decision | Rejected |
|---|---|---|
| Auto-linking | Only when Google is authoritative for the address and an existing identity reports it now | Any verified match |
| Sign-up | Allowed email domains, or an invitation | Open sign-up, invitations only |
| Session store | Database table, owned by the API | Stateless cookie with a version counter |
| Web app and database | API internal auth routes; web app stays database-free | Giving the web app database access |
| API bearer | EdDSA JWT, 5 minutes | HS256 shared secret |
| Orchestrator | API calls it with its service token and the acting user; no user tokens forwarded | Forwarding the user's bearer |
| Lifetimes | 7 days idle, 30 days absolute | 24 h / 7 d, 12 h fixed |
| OAuth library | `arctic` and our own session code | Auth.js |
| CSRF | `SameSite=Lax` plus an origin check | Adding a double-submit token |
| Deletion | Soft delete and scrub | Hard delete |
| GitHub repo tokens | Out of scope, left to research [#49](https://github.com/Rajnish-J/ADLC/issues/49) | Keeping the sign-in token for repo calls |

## How to run and use it

There is nothing to run. Read [ADR 0006](../../adr/0006-identity-linking-and-session-model.md) before starting any of
#10 to #14. Its **Consequences** section lists what each issue has to build.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #9 | An ADR in `docs/adr/` records the decision | `docs/adr/0006-identity-linking-and-session-model.md`, status accepted | File in the branch; owner sign-off | Done |
| 2 | #9 | The ADR covers linking, duplicate emails, unverified emails, session lifetime, CSRF and cookie flags | ADR sections Identities and linking, Web sessions, CSRF | Each topic located in the ADR during ship-check | Done |
| 3 | #9 | Issues #10 to #14 reference the ADR and need no further identity decisions | A comment on each issue links the ADR and names its sections | One ADR comment found on each of #10 to #14 | Done |
| 4 | #9 | Security review signs off on the model | Security Scanner review; findings folded in; four decision changes approved by the owner | Review verdict "sign off with changes", changes applied, owner sign-off | Done |
| 5 | #9 | Decision to lock: N identities, email matching, session transport, PAT, dev bypass, deletion and unlinking | ADR sections Identities and linking, Web sessions, API bearer, Other clients and modes, Account deletion | Reviewed against the issue's list | Done |

## Test report

The change is documentation only. These checks were run on the branch (Windows, local), with a throwaway Postgres for
the database steps:

| Command (in `v2/`) | Result |
|---|---|
| `npm run lint` | Pass |
| `npm run typecheck` | Pass |
| `npm test` | 169 of 170 pass. The one failure is pre-existing (see below) |
| `npm run build` | Pass |
| `npm run db:migrate`, `npm run db:seed`, twice | Pass |
| `npm run test:db` | 59 of 59 pass, 7 files |
| `npm run db:generate -w @adlc/api` | No migration drift |
| `npx prettier --check` on the ADR | Pass |

- **Pre-existing failure:** `tests/with-env.test.ts`, "passes the file to the command, and real variables win", fails
  the same way on untouched `develop`, only on Windows. [PR #83](https://github.com/Rajnish-J/ADLC/pull/83) fixes it.
  CI runs on Ubuntu, where it passes.
- **Not run locally:** the Python checks (ruff, mypy, pytest), because `uv` is not installed here. This branch
  changes no Python; CI runs them.
- No tests were added, because there is no code.

## Known limitations and follow-ups

- **New schema needed before sign-up works:** the organization's allowed-domain list, an invitations table and
  `users.deleted_at`. No issue covers these yet.
- **#10 and #11** must add a unique constraint on `oauth_identities (user_id, provider)`.
- **#11:** check whether `arctic`'s GitHub provider supports PKCE. The ADR says "PKCE wherever the provider supports
  it; `state` always".
- **Residual risk, recorded in the ADR:** a GitHub account with a stale but still-verified address on an allowed
  domain can sign up as a new user. Invitation-only sign-up would close it.
- The GitHub sign-in mechanism (GitHub App or OAuth App) follows research #49.
