# BFF sessions and API bearer verification

## Overview

Signing in with Google or GitHub now keeps the browser signed in. The web app holds an encrypted session cookie, calls
the API with a short-lived signed bearer, and the API checks that bearer against a session row on every request. The
rules are [ADR 0006](../../adr/0006-identity-linking-and-session-model.md).

- Sub-issue: [#12 BFF sessions and API bearer verification](https://github.com/Rajnish-J/ADLC/issues/12)
- Parent spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66). This work covers
  **only #12**.
- Branch: [`feat/bff-sessions-api-bearer`](https://github.com/Rajnish-J/ADLC/tree/43f6be13d6e68896371ffa546c9eb3452ac5d4df)

A real Google or GitHub sign-in has not been run against this branch. It needs real OAuth credentials.

## What was built

### #12 BFF sessions and API bearer verification (`e32fc35`, `131cfb0`)

**API (`v2/apps/api/src`)**

- A `sessions` table (migration `0009_sessions`). The `id` column is the SHA-256 of the session id, so a database leak
  yields no live session.
- `auth/sessions.ts` creates, rotates and revokes sessions, and revokes all of one user's. A session ends 7 days after
  its last use and at the latest 30 days after sign-in. Use is recorded at most once a minute. The database clock
  decides every expiry.
- `POST /internal/auth/sign-in` now also creates a session and revokes the one the browser had before.
  `POST /internal/auth/sign-out` revokes a session.
- `auth/bearer.ts` provides `requireUser`: `EdDSA` only, `aud: adlc-api`, at most 300 seconds, a live session whose
  user matches `sub` and is not deleted. `GET /me` is the first route that uses it.

**Web app (`v2/apps/web/src`)**

- `server/auth/sessionCookie.ts`: `__Host-adlc_session`, encrypted with A256GCM using a key derived from
  `AUTH_SESSION_SECRET`, `HttpOnly`, `SameSite=Lax`, `Secure`. The prefix and `Secure` are dropped only for local
  http outside production.
- `server/auth/forward.ts`: `/api/v1/<path>` is `<path>` at the API. Only `Accept` and `Content-Type` cross, plus the
  bearer. Internal routes and encoded path tricks get 404.
- `proxy.ts`: every request that is not GET, HEAD or OPTIONS must be same-origin, else 403. Pages also send
  `Content-Security-Policy: frame-ancestors 'none'`.
- `POST /api/auth/sign-out` revokes the session, clears the cookie and goes to `/login`.
- `/login` and `/account` are plain pages. `/account` shows the signed-in person and redirects to `/login` on 401.
  `/login` never calls the API, so the redirect cannot loop.

**Settings**

With `AUTH_MODE=oauth` the web app does not start without `AUTH_SESSION_SECRET` (32 characters or more) and
`AUTH_SIGNING_KEY`, and the API does not start without `AUTH_JWKS`. The orchestrator and `dev` mode are unchanged.

## Files changed

| Area | Files (under `v2/` unless noted) |
|---|---|
| API | `apps/api/src/auth/*`, `users/routes.ts`, `app.ts`, `server.ts`, `db/schema.ts`, migration 0009 |
| Web | `apps/web/src/server/auth/*`, `app/{login,account}`, `app/api/auth/sign-out`, `app/api/v1`, `proxy.ts`, `startup.ts`, `next.config.ts` |
| Shared | `packages/contracts/src/auth.ts`, `packages/core/src/env.ts` |
| Docs and settings | `.env.example`, `services/orchestrator/SCHEMA.md`, `docs/api/contracts.md` (generated, from the repository root) |

Most added lines are the generated migration snapshot.

## Architecture and decisions

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Web app
  participant A as API
  B->>W: OAuth callback
  W->>A: sign-in (internal token)
  A-->>W: user id, session id
  W-->>B: encrypted cookie
  B->>W: /api/v1/me with cookie
  W->>A: /me with 5 minute bearer
  A->>A: check signature and session
  A-->>W: user
  W-->>B: user
```

Decided during implementation:

| Decision | Alternative not taken |
|---|---|
| Fail at startup without session secrets, as ADR 0006 says | Keep them optional and answer `not_configured` |
| A separate `requireOauthSecrets` check, so the shared loaders and the Python validator do not change | Make the loaders require them |
| A minimal `/login` page now; #33 designs the real one | Redirect to a 404 |
| A catch-all proxy plus `GET /me` | A server helper only |
| Rotate on sign-in, with tested functions for later privilege changes | Also build "sign out everywhere" |
| Add `/account` so that the 401 redirect happens in the running app | Count the unused helper as enough |
| Rotation keeps the original sign-in time, so it cannot extend the 30 day limit | Restart the limit on rotation |

A bug found while checking `/account`: with no settings at build time, Next.js never reached `headers()`, built the
page ahead of time and sent every visitor to `/login`. `getFromApi` now reads the request first, and a test covers it.

## How to run and use it

From `v2/`, with `.env` copied from `.env.example`:

```bash
openssl rand -base64 32            # AUTH_SESSION_SECRET
node scripts/auth-keys.mjs         # AUTH_SIGNING_KEY and AUTH_JWKS
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev:api                    # and in another terminal: npm run dev:web
```

Set `AUTH_MODE=oauth` and the Google or GitHub client values, then open `http://localhost:3000/login`.
The example file sets `AUTH_MODE=dev`, which has no way to sign in until
[#13](https://github.com/Rajnish-J/ADLC/issues/13).

| Path | What it does |
|---|---|
| `/login` | Provider links, and a sign-out button when there is a session cookie |
| `/account` | The signed-in person |
| `/api/v1/me` | The same as JSON, 401 without a live session |
| `POST /api/auth/sign-out` | Ends the session |

A protected page calls `getFromApi(path, returnTo)`. A protected API route uses the `requireUser` hook.

## Traceability

Issue #12:

| # | Criterion | Implementation | Test or proof | Status |
|---|---|---|---|---|
| 1 | Encrypted, httpOnly, sameSite cookie; secure in production | `sessionCookie.ts`, `cookies.ts` | `session.test.ts` (flags, encryption, local http) | Done |
| 2 | Rotation on privilege change; sign-out clears the cookie | `sessions.ts`, `signOut.ts` | `sessions.db.test.ts` (rotate, revoke all), `session.test.ts` (sign-out) | Done, see note |
| 3 | The proxy forwards a short-lived signed bearer | `forward.ts`, `apiClient.ts` | `session.test.ts` (claims, 300 s, headers) | Done |
| 4 | The API verifies it, resolves the user, rejects expired or tampered | `bearer.ts`, `internalToken.ts` | `sessions.db.test.ts` | Done |
| 5 | CSRF protection on mutating requests | `proxy.ts` | `proxy.test.ts`, live cross-site POST answered 403 | Done |
| 6 | 401 redirects to login without a loop | `getFromApi.ts`, `account/page.tsx` | `session.test.ts`, live run: one redirect to `/login` | Done |
| 7 | Integration tests for sign-in, expiry, tampering, sign-out | | `sessions.db.test.ts` | Done |

Note on 2: nothing changes a user's privileges yet (no linking, unlinking or role editing). The functions exist and are
tested, and nothing calls them outside sign-in and sign-out.

Spec #66:

| Criterion | Test or proof | Status |
|---|---|---|
| Both providers sign in end to end | Providers are mocked in tests; no run with real credentials | Open |
| Sessions survive normal navigation and expire safely | `sessions.db.test.ts` (sliding, idle and absolute limits), `session.test.ts` | Done |
| RBAC is enforced in services | [#15](https://github.com/Rajnish-J/ADLC/issues/15) | Open |
| Auth and admin actions appear in the audit log | [#16](https://github.com/Rajnish-J/ADLC/issues/16) | Open |
| No Microsoft, Entra or Azure auth code remains | A search of `v2/` finds only tests that expect `AUTH_MODE=entra` to be refused | Done |

## Test report

| Command (from `v2/`) | Result | Time |
|---|---|---|
| `npm ci` | pass | not timed |
| `npm run lint` | pass | 4.2 s |
| `npm run typecheck` | pass | 10.9 s |
| `npm test` | 25 files, 361 passed, 1 skipped | 5.7 s |
| `npm run build` | pass | 6.4 s |
| `npm run test:db` | 11 files, 128 passed | 13.6 s |
| `npm run db:migrate` and `db:seed`, twice | pass | not timed |
| `npm run db:generate -w @adlc/api` | no new migration | 1.3 s |
| `npm run docs:lint` | pass | 1.0 s |
| `npm run docs:api:check` | pass | 0.4 s |
| `uv run ruff check .`, `ruff format --check .` | pass | under 0.1 s |
| `uv run mypy` | 15 files, no issues | 0.2 s |
| `uv run pytest` | 30 passed | 1.4 s |

The `lychee` link check runs only in CI. `npm test` needs no database; `npm run test:db` needs `DATABASE_URL` and a
running Postgres.

| Test | What it proves |
|---|---|
| `apps/api/src/auth/sessions.db.test.ts` | Sign-in creates a hashed session; bad, expired and revoked bearers get 401; expiry limits; rotation |
| `apps/web/src/server/auth/session.test.ts` | Cookie flags and tampering, proxy headers and path tricks, sign-out, 401 redirect |
| `apps/web/src/proxy.test.ts` | Which mutating requests count as same-origin |
| `packages/core/src/env.test.ts` | The startup check per service and mode |
| `google.test.ts`, `github.test.ts` | Updated for the session secret and session id; Google also checks the cookie and the previous session |
| `signIn.db.test.ts`, `migrate.db.test.ts` | Updated for `sessionId` and the new table |

A live run of the built web app and the API against a temporary database confirmed `/me` through the proxy, the 403 on
a cross-site POST, sign-out, and the `/account` redirects.

## Known limitations and follow-ups

- Real Google and GitHub sign-in is untested.
- If the API cannot be reached at sign-out, the cookie is cleared but the session row stays live until it expires.
- The proxy gives up after 30 seconds. The event stream of [#19](https://github.com/Rajnish-J/ADLC/issues/19) needs
  another limit.
- No protected POST route exists yet, so forwarding a request body is covered by unit tests only.
- Linking, unlinking and role changes must call `rotateSession` or `revokeUserSessions` when they are built.
- Sign-out is not audited yet ([#16](https://github.com/Rajnish-J/ADLC/issues/16)).
