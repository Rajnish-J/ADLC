# Env-gated dev bypass

## Overview

With `AUTH_MODE=dev` a developer signs in as a seeded user, with no Google or GitHub credentials. The mode only starts
on a developer's own machine. The rules are in [ADR 0006](../../adr/0006-identity-linking-and-session-model.md),
"Other clients and modes".

- Sub-issue: [#13 Env-gated dev bypass](https://github.com/Rajnish-J/ADLC/issues/13)
- Parent spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66). This work covers
  **only #13**.
- Branch: [`feat/env-gated-dev-bypass`](https://github.com/Rajnish-J/ADLC/tree/1d54b2d464304f9ac3921cc433ca5d9f95d156b8)

## What was built

### #13 Env-gated dev bypass (`4363c28`)

Dev mode changes only how the web app creates a session. The cookie, the bearer and the API's checks are the same as
after an OAuth sign-in.

```mermaid
sequenceDiagram
  Browser->>Web: GET /login
  Web->>API: GET /internal/auth/dev-users
  Browser->>Web: POST /api/auth/dev/sign-in (userId)
  Web->>API: POST /internal/auth/dev-sign-in
  API-->>Web: new session id
  Web-->>Browser: 303 with the session cookie
```

**Boot rule** (`packages/core/src/env.ts`, `services/orchestrator/app/config.py`)

- `AUTH_MODE=dev` needs `NODE_ENV` to be exactly `development` or `test`, and `WEB_URL` to be plain http on
  `localhost` or `127.0.0.1`. The API, the web app and the orchestrator apply it.
- `tests/env-cases.json` holds the cases that both validators run.

**API** (`apps/api/src`)

- `auth/devRoutes.ts`: `GET /internal/auth/dev-users` and `POST /internal/auth/dev-sign-in`. Both accept only the web
  app's internal token, and are registered only in dev mode.
- Only the users `db/seed.ts` adds (`SEEDED_USER_EMAILS`) can be listed or chosen, and never a deleted one.

**Web app** (`apps/web/src`)

- `app/login/DevUserPicker.tsx`: one button per seeded user. In dev mode it replaces the provider links.
- `server/auth/devSignIn.ts`, served at `POST /api/auth/dev/sign-in`: revokes the browser's previous session, sets the
  session cookie and redirects to a safe return path. It answers 404 outside dev mode. The same-origin check in
  `proxy.ts` covers it.

## Files changed

| Area | Files |
|---|---|
| Boot rule | `v2/packages/core/src/env.ts`, `v2/services/orchestrator/app/config.py`, `v2/tests/env-cases.json`, `v2/.env.example` |
| Contracts | `v2/packages/contracts/src/auth.ts`, `docs/api/contracts.md` (generated) |
| API | `v2/apps/api/src/auth/devRoutes.ts`, `auth/routes.ts`, `app.ts`, `server.ts`, `db/seed.ts` |
| Web | `v2/apps/web/src/server/auth/devSignIn.ts`, `apiClient.ts`, `app/login/`, `app/api/auth/dev/sign-in/route.ts` |
| Tests | `devSignIn.db.test.ts`, `devSignIn.test.ts`, `google.test.ts`, `github.test.ts` |

## Decisions

- **Cookie only.** #13 says "header or cookie". The owner chose the cookie alone, so the API accepts no new kind of
  credential.
- **The ADR's rule, not only "refuse production".** An unset `NODE_ENV` is refused too.
- **`NODE_ENV=development` lives in `.env.example`.** A start script that sets it by default was rejected, because it
  would count anything started through it as development.
- **Missing keys do not stop the boot in dev mode.** The login page says which variables to set.
- **Existing tests.** With the owner's approval, the `AUTH_MODE=dev` case in `google.test.ts` and `github.test.ts` uses
  a localhost `WEB_URL`, and the Google one expects the unprefixed `adlc_oauth` cookie that local http gives.

## How to run it

All commands run in `v2/`.

1. Copy `.env.example` to `.env`. An older `.env` needs the line `NODE_ENV=development`.
2. Run `node scripts/auth-keys.mjs` and put `AUTH_SIGNING_KEY` and `AUTH_JWKS` in `.env`, with an
   `AUTH_SESSION_SECRET` from `openssl rand -base64 32`.
3. `npm run db:up`, `npm run db:migrate`, `npm run db:seed`.
4. `npm run dev:api` and `npm run dev:web`, then open `http://localhost:3000/login`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #13 | `AUTH_MODE=dev` selects a seeded user via header or cookie | `devRoutes.ts`, `devSignIn.ts` (cookie) | `devSignIn.db.test.ts`, `devSignIn.test.ts` | Done |
| 2 | #13 | Boot fails when `AUTH_MODE=dev` and `NODE_ENV=production` | `env.ts`, `config.py` | `env-cases.json`; all three services started by hand | Done |
| 3 | #13 | The login page shows a dev user picker only in dev mode | `login/page.tsx` | Checked by hand in both modes; no automated test | Done |
| 4 | #13 | Dev users are seeded by #4 | `db/seed.ts` | `devSignIn.db.test.ts` | Done |
| 5 | #13 | Tests assert production refusal and successful dev resolution | | `env-cases.json`, `devSignIn.db.test.ts` | Done |

Spec #66 criteria that stay open: both providers signing in end to end (no run with real credentials), RBAC (#15) and
the audit log (#16).

## Test report

Run in `v2/` against a local Postgres.

| Command | Result |
|---|---|
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm test` | pass: 26 files, 376 tests, 1 skipped |
| `npm run test:db` | pass: 12 files, 133 tests |
| `npm run build` | pass |
| `npm run docs:api:check`, `npm run docs:lint` | pass |
| `npm run db:migrate` and `db:seed`, twice each | pass |
| `npm run db:generate -w @adlc/api` | no new migration |
| `uv run ruff check .`, `ruff format --check .`, `mypy` | pass |
| `uv run pytest` | pass: 36 tests |

New tests:

- `apps/api/src/auth/devSignIn.db.test.ts`: only seeded users are listed; the new session works on `/me`; other and
  deleted users are refused; only the web app's token is accepted; the routes are absent in oauth mode.
- `apps/web/src/server/auth/devSignIn.test.ts`: the cookie is set and the previous session ended; unsafe return paths go
  to `/`; 404 in oauth mode; no start in production; errors set no cookie.
- Six new cases in `tests/env-cases.json`: the boot rule, in both validators.

By hand, with the API and web app running: signed in as a developer, loaded `/account`, signed out and got 401 with the
old cookie; a cross-site POST got 403; in oauth mode the login page showed only the providers and the dev route gave
404.

## Known limitations and follow-ups

- Dev sign-ins are not written to the audit log. That belongs with [#16](https://github.com/Rajnish-J/ADLC/issues/16).
- The login page's picker has no automated test.
- Under `npm run dev`, the API's file watcher stays open after a refused boot. No server starts.
