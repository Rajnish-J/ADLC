# Personal access tokens

## Overview

The VS Code extension and scripts have no browser session, so they call the API with a personal access token. A person
creates, lists and revokes tokens in the web app, and can sign out everywhere. The rules are in
[ADR 0006](../../adr/0006-identity-linking-and-session-model.md), "Other clients and modes" and "Revocation".

- Sub-issue: [#14 Personal access tokens for the extension](https://github.com/Rajnish-J/ADLC/issues/14)
- Parent spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66). This work covers
  **only #14**.
- Branch: [`feat/personal-access-tokens`](https://github.com/Rajnish-J/ADLC/tree/91f684d8f23898ad80a2b4ac8b7d9ff87f70e4c3)

## What was built

### #14 Personal access tokens (`34b7f1e`)

```mermaid
sequenceDiagram
  Person->>Web: POST /api/v1/tokens (session cookie)
  Web->>API: POST /tokens (session bearer)
  API-->>Person: the token, once
  Extension->>API: GET /me (Authorization: Bearer sdlc_pat_...)
  API-->>Extension: user and organization
```

**Storage** (`personal_access_tokens`, migration `0010`)

- A token is `sdlc_pat_` and 32 random bytes in base64url. Only its SHA-256 is stored, with its first 13 characters as
  a hint.
- Every token expires, after 30, 90 (default) or 365 days. The database's clock decides.
- `last_used_at` is written at most once a minute. A revoked token keeps its row.

**API** (`apps/api/src/auth`)

- `bearer.ts`: `requireUser` accepts a token in place of the session bearer. It sets `request.authMethod` to `token`
  or `session`. A token of a deleted user is refused.
- `tokens.ts`: create, list, revoke and use.
- `tokenRoutes.ts`:

| Route | Session | Token |
|---|---|---|
| `GET /tokens` | lists | 403 |
| `POST /tokens` | needs a sign-in from the last 10 minutes | 403 |
| `DELETE /tokens/:id` | own tokens, else 404 | its own id only, else 403 |
| `DELETE /tokens/current` | 400 | revokes itself |

- Rotating a session keeps the sign-in time, so it never makes an old sign-in recent.
- Creating and revoking write an audit entry in the same transaction, with `authMethod` and the client (`web` for a
  session, `api` for a token). It holds neither the token nor its hash.

**Sign out everywhere**

- `POST /internal/auth/sign-out-everywhere` (web app only) ends every session of the user, revokes their tokens unless
  asked not to, and writes an audit entry.
- The web app reports success only when the API confirms it. Otherwise other devices could stay signed in unnoticed.

**Web app** (`apps/web/src`)

- `app/settings/tokens/`: the token page. A new token is held only in the component's state, so a reload removes it.
  Tokens created in the last 7 days are pointed out.
- `app/account/page.tsx` links to it.

## Files changed

| Area | Files |
|---|---|
| Contracts | `v2/packages/contracts/src/accessTokens.ts`, `index.ts`, `docs/api/contracts.md` (generated) |
| Database | `v2/apps/api/src/db/schema.ts`, `migrations/0010_personal_access_tokens.sql` and its snapshot, `v2/services/orchestrator/SCHEMA.md` |
| API | `v2/apps/api/src/app.ts`, `auth/tokens.ts`, `tokenRoutes.ts`, `bearer.ts`, `sessions.ts`, `routes.ts` |
| Web | `v2/apps/web/src/app/settings/tokens/`, `app/api/auth/sign-out-everywhere/route.ts`, `app/account/page.tsx`, `server/auth/signOut.ts`, `apiClient.ts` |
| Tests | `tokens.db.test.ts`, `accessTokens.test.ts`, `session.test.ts`, `migrate.db.test.ts` |

## Decisions

Made by the owner:

- Sign out everywhere is part of this work, with "revoke tokens too" ticked by default.
- The notice ADR 0006 asks for is shown on the token page only. There is no email system yet.
- There is no token that never expires, unlike v1.
- The page is `/settings/tokens`.

Made during implementation:

- `DELETE /tokens/current` lets a client revoke its token without knowing the token's id.
- `migrate.db.test.ts` lists the new table and index. No assertion was removed.

## How to run and use it

All commands run in `v2/`. Set up sign-in as in the [dev bypass docs](../env-gated-dev-bypass/README.md), then run
`npm run db:migrate`.

1. `npm run dev:api` and `npm run dev:web`.
2. Sign in, open `http://localhost:3000/settings/tokens` and create a token. Copy it then.
3. `curl -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/me`
4. To revoke it from the client:
   `curl -X DELETE -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/tokens/current`

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #14 | Create, list and revoke PATs from the web settings page | `app/settings/tokens/`, `tokenRoutes.ts` | `tokens.db.test.ts`; page driven in a headless browser | Done |
| 2 | #14 | `sdlc_pat_` prefix, hashed at rest, shown once | `tokens.ts` | "creates a prefixed token that is shown once and stored only as a hash"; browser reload check | Done |
| 3 | #14 | PAT auth works on the API and records `authMethod = token` | `bearer.ts` | "signs in on the API, records authMethod = token..." | Done |
| 4 | #14 | A PAT cannot list or mint other tokens; it can revoke itself | `tokenRoutes.ts` | "does not let a token list, create or revoke other tokens...", "lets a token revoke itself by ..." | Done |
| 5 | #14 | Expiry and `last_used_at` are recorded | `tokens.ts` | "records when a token of ... days expires", the `last_used_at` checks | Done |
| 6 | #14 | Tests cover creation, use, revocation and privilege boundaries | | `tokens.db.test.ts` | Done |

Spec #66 criteria that stay open: both providers signing in end to end (no run with real credentials), RBAC (#15), and
auth and admin actions in the audit log (#16; only some actions are written so far).

## Test report

Run in `v2/` against a local Postgres.

| Command | Result |
|---|---|
| `npm run lint` | pass (4s) |
| `npm run typecheck` | pass (11s) |
| `npm test` | pass: 27 files, 389 tests, 1 skipped (6s) |
| `npm run build` | pass (6s) |
| `npm run db:migrate` and `db:seed`, twice each, on an empty database | pass |
| `npm run test:db` | pass: 13 files, 150 tests (15s) |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:api:check`, `npm run docs:lint` | pass |
| `uv run ruff check .`, `ruff format --check .`, `mypy` | pass |
| `uv run pytest` | pass: 36 tests |

The CI link check (`lychee`) is not installed locally; CI runs it on the pull request.

New or changed tests:

- `apps/api/src/auth/tokens.db.test.ts`: creation and hashing; the three lifetimes; bad input; the 10 minute rule;
  use and `last_used_at`; refusal of unknown, expired, revoked and deleted-user tokens; what a token may not do;
  self-revocation; one user cannot touch another's tokens; audit entries; sign out everywhere.
- `packages/contracts/src/accessTokens.test.ts`: the accepted names and lifetimes.
- `apps/web/src/server/auth/session.test.ts`: sign out everywhere, including no success claim when the API fails.
- `apps/api/src/db/migrate.db.test.ts`: the new table and index exist.

By hand, in dev mode against a temporary database: created, used and revoked a token; a token got 403 on `GET /tokens`;
a cross-site sign out everywhere got 403; a real one ended the old cookie and the token. A headless browser ran the
page: the token was shown once, was gone after a reload, revoke and sign out everywhere worked, with no console errors.

## Known limitations and follow-ups

- No email is sent for a new token.
- `requireUser` accepts tokens, so a later session-only route (linking identities, changing the email, deleting the
  account) must check `request.authMethod` itself.
- The token page has no automated browser test.
- The extension's sign-in is [#42](https://github.com/Rajnish-J/ADLC/issues/42); the audit log is
  [#16](https://github.com/Rajnish-J/ADLC/issues/16).
