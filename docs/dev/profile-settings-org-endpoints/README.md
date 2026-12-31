# Profile, settings and org endpoints

## Overview

The API gateway now lets a person manage their own account, lets everyone in an organization see who else is in it, and
lets org admins change the organization. The web app's settings pages
([#36](https://github.com/Rajnish-J/ADLC/issues/36)) build on these routes.

- Spec: [#68 API gateway](https://github.com/Rajnish-J/ADLC/issues/68). It stays open for
  [#22 Memory endpoints](https://github.com/Rajnish-J/ADLC/issues/22).
- Sub-issue: [#25 Profile, settings and org endpoints](https://github.com/Rajnish-J/ADLC/issues/25).
- Branch: `feat/profile-settings-org-endpoints`, from `develop`.

## What was built

### #25, commit `df1411a`

| Route (under `/api/v1`) | Who | Answer |
| --- | --- | --- |
| `GET /me` | signed in | `user`, `organization`, `capabilities`, `preferences` |
| `PATCH /me` | the person themselves | the same |
| `GET /org/members` | signed in | `{ users }`, by display name |
| `GET /org/settings` | org admin | `{ organization, emailDomains }` |
| `PATCH /org/settings` | org admin, signed in to the web app | the same |
| `PATCH /org/members/:userId` | org admin, signed in to the web app | the changed user |

- `capabilities` lists what the person may do outside a project: every permission for an org admin, none for a member.
  Project permissions still come from the role in each project.
- `preferences` is free-form JSON for the clients. In `PATCH /me`, each key sent replaces the saved one, `null` removes
  it, and keys left out stay. The merged result is limited to 16 KB.
- `emailDomains` in `PATCH /org/settings` replaces the whole list of sign-up domains. A public mail provider, such as
  `gmail.com`, cannot be added. One that is already in the database can stay.
- The last org admin cannot be made a member.
- Access tokens needed no change. `GET` and `POST /tokens`, `DELETE /tokens/:id` and the schemas in
  [accessTokens.ts](../../../v2/packages/contracts/src/accessTokens.ts) are the contract for the web settings page.

## Files changed

| Area | Files |
| --- | --- |
| Contracts | `packages/contracts/src/`: `profile.ts`, `org.ts`, their tests, `index.ts` |
| API | `apps/api/src/`: `users/service.ts`, `users/routes.ts`, `org/service.ts`, `org/routes.ts`, `app.ts` |
| Database | `apps/api/src/db/schema.ts`, `migrations/0011_user_preferences.sql` and its snapshot and journal |
| Tests | `users/profile.db.test.ts`, `org/org.db.test.ts`, `auth/sessions.db.test.ts`, `auth/permissionChecks.test.ts` |
| Docs | [ADR 0010](../../adr/0010-role-based-access-control.md), [contracts reference](../../api/contracts.md) |

Paths are relative to `v2/`, except the docs.

## Architecture and decisions

```mermaid
flowchart LR
  C[Web app or extension] --> H[requireUser hook]
  H --> U[users routes]
  H --> O[org routes]
  O -->|writes need a session| S[org service: org.manage]
  U --> P[users service: own row only]
  S --> DB[(Postgres, with audit_log)]
  P --> DB
```

- **Your own account needs no permission** ([ADR 0010](../../adr/0010-role-based-access-control.md)).
  `users/service.ts` only touches the caller's row, and is on the exception list of `permissionChecks.test.ts`.
- **Org changes need a web session.** A leaked access token therefore cannot make anyone an admin or open sign-up.
  Reading the settings works with a token.
- **Org changes run one after the other.** The service locks the organization row and reads the caller's role again, so
  two admins who demote each other at the same moment cannot leave the organization without one.
- **The directory is open to every member,** because project owners and leads pick members by email.
- **Audit:** `user.profile_updated` names the changed fields and never their values, because entries cannot be deleted.
  `organization.updated` and `user.org_role_changed` hold the old and new values. A change that changes nothing adds no
  entry.
- **`MeSchema` is unchanged.** `MyProfileSchema` extends it, so the identity hook and the web app's `getMe` work as
  before.

Rejected: a fixed set of preference keys (no client has settled on any), and a directory only for admins (owners and
leads could not use a member picker).

## How to run and use it

No new environment variables. The new column needs the migration:

```bash
cd v2
npm run db:up
npm run db:migrate
npm run dev:api
```

With a personal access token from `/settings/tokens` in `$TOKEN`, and the API at `$API`:

```bash
curl -H "Authorization: Bearer $TOKEN" $API/api/v1/me

curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/json' \
  -d '{"displayName":"Ada","preferences":{"theme":"dark"}}' $API/api/v1/me
```

The two org `PATCH` routes answer `403 session_required` to a token.

| Status and code | When |
| --- | --- |
| `400 invalid_request` | The body is not valid, or adds a public mail provider |
| `403 forbidden` | Not an org admin |
| `403 session_required` | An org change with an access token |
| `404 not_found` | No such person in this organization, or their account is deleted |
| `409 last_admin` | The change would leave no org admin |
| `409 domain_taken` | Another organization uses the domain |

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #25 | `GET /me` with capabilities; update name and preferences | `users/service.ts`, `users/routes.ts` | `profile.db.test.ts` | Done |
| 2 | #25 | Org directory for pickers; org settings for admins | `org/service.ts`, `org/routes.ts` | `org.db.test.ts` | Done |
| 3 | #25 | Access-token management contract | `accessTokens.ts`, `auth/tokenRoutes.ts` | `accessTokens.test.ts`, `tokens.db.test.ts` | Done |
| 4 | #25 | Self-service and admin-only boundaries are tested | the two new database test files | `npm run test:db` | Done |
| 5 | #68 | Every endpoint validates with the contracts | holds for the routes here | waits for #22 | Open |
| 6 | #68 | Permissions are enforced in services | holds for the routes here | waits for #22 | Open |
| 7 | #68 | Errors use one envelope | holds for the routes here | waits for #22 | Open |

## Test report

Run on 2026-12-24 on Windows, with Postgres from Docker Compose. All passed.

| Command (in `v2/`) | Result | Time |
| --- | --- | --- |
| `npm run lint` | pass | 8 s |
| `npm run typecheck` | pass | 19 s |
| `npm test` | 652 tests in 40 files | 12 s |
| `npm run build` | pass | 18 s |
| `npm run test:db` | 324 tests in 26 files | 44 s |
| `npm run docs:lint` | pass | 3 s |
| `npm run docs:api:check` | pass | 2 s |
| `npm run db:migrate` and `db:seed`, twice, on an empty database | pass | 13 s |
| `npm run db:generate -w @adlc/api` | no missing migration | 2 s |

| Command (in `v2/services/orchestrator/`) | Result |
| --- | --- |
| `uv sync --locked` | pass |
| `uv run ruff check .` and `uv run ruff format --check .` | pass |
| `uv run mypy` | pass, 15 files |
| `uv run pytest` | 36 tests |

The link check of the Docs CI job (lychee) is not installed on this machine and runs on the pull request.

New and changed tests:

- `org.test.ts`, `profile.test.ts`: the request and answer schemas refuse bad names, domains, sizes and unknown fields.
- `profile.db.test.ts`: capabilities per org role, the preference merge, only the caller's row changes, no values in the
  audit log, and `401` without a bearer.
- `org.db.test.ts`: the directory, admin-only and session-only rules (also calling the services directly), sign-up
  domains, the last admin, and two admins demoting each other.
- `sessions.db.test.ts`: the exact `/me` body now includes `capabilities` and `preferences`.
- `permissionChecks.test.ts`: `users/service.ts` is a listed exception.

To rerun: `npm test`, then `npm run test:db` with the database up.

## Known limitations and follow-ups

- There are no routes to create, list or revoke invitations, although the table exists. No issue asks for them yet.
- Restoring an archived project is still not possible over the API.
- Org and profile changes send no live event, so other open clients see them when they next load.
- The directory is not paged.
- The list of public mail providers is short and fixed. It stops mistakes, not every open provider.
