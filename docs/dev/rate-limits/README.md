# Request limits

## Overview

Until now, a client could call v2 as often as it liked. Chat turns call a paid AI provider, repository syncs run git, and
sign-in and the GitHub webhook answer anyone. The API now limits how often each person can call it, and how often an
address can fail to prove who it is. Sign-in is limited by the reverse proxy, which the deployment guide now describes.

- Issue: [#132 Limit how often the API, sign-in and chat can be called](https://github.com/Rajnish-J/ADLC/issues/132). It
  stands alone, without a parent spec. The [security review](../../SECURITY_REVIEW.md) (#46) found the gap
- Branch: `feat/rate-limits`, pull request [#144](https://github.com/Rajnish-J/ADLC/pull/144)
- How to work with it: [Request limits](../../DEPLOYMENT.md#request-limits) and
  [Reverse proxy](../../DEPLOYMENT.md#reverse-proxy) in DEPLOYMENT

## What was built

### #132 Limit how often the API, sign-in and chat can be called

Commit `1670c29`.

- **Limits per person** for chat, repository syncs, other git and GitHub work, starting runs and memory, and one for all
  routes together. The [table](../../DEPLOYMENT.md#request-limits) has the numbers.
- **A limit per address** for requests that fail to prove who sent them: a missing or wrong token on `/api/v1`, and a
  webhook with a wrong signature.
- **`429` with `Retry-After`** and the code `rate_limited`. The message says how long to wait.
- **`TRUSTED_PROXIES`**, a new optional setting: whose `X-Forwarded-For` the API believes.
- **Documentation of the proxy**, with an example for nginx.

## Files changed

| Area | Files (below `v2/` unless noted) |
|---|---|
| Limiter | `apps/api/src/rateLimit.ts` (new), `errors.ts` |
| Wiring | `apps/api/src/app.ts`, `server.ts`, `auth/bearer.ts`, `repos/webhooks.ts` |
| Limited routes | `routes.ts` in `apps/api/src/catalog`, `chat`, `memory`, `repos` and `runs` |
| Settings | `packages/core/src/env.ts`, `.env.example` |
| Tests | `rateLimit.test.ts`, `rateLimit.db.test.ts` (new), `webhooks.db.test.ts`, `env.test.ts`, `session.test.ts`, `tests/apiProject.ts` |
| CI | `.gitleaks.toml` (repository root): allows the made-up token of the example below |
| Docs | `docs/DEPLOYMENT.md`, `INSTALL.md`, `SECURITY_REVIEW.md`, `THREAT_MODEL.md` |

## Architecture and decisions

```mermaid
flowchart LR
  B[Browser] --> P[Reverse proxy<br/>limit per address]
  X[VS Code extension] --> P
  G[GitHub webhook] --> P
  P -- "sign-in, pages" --> W[Web app]
  P -- "/api/v1, /webhooks/github" --> A
  W -- "signed token" --> A
  subgraph A[API]
    F[Failures per address] --> U[Limits per person] --> R[Route]
  end
```

Decided by the author:

| Question | Decision |
|---|---|
| Where to limit addresses? | The API for what reaches it directly, the proxy for the web app. Not in the web app too |
| Which limits? | The proposed numbers, fixed in the code. No setting for each number |
| Own module or `@fastify/rate-limit`? | A small own module. The plugin counts every request, and here only failures count per address |

Choices made on the way:

- **One number for each key.** The limiter stores when a key has all its calls back. That gives a burst, a steady refill
  and the exact time to wait. Keys that are full again are forgotten.
- **By person, not by token,** so more tokens do not give more calls.
- **Before the body is read.** A refused request costs neither the upload nor the work.
- **What the web app signed is never held against its address.** Everyone in a browser comes from the address of the web
  app, so one person could otherwise lock out all others.
- **Good webhooks are never counted,** because GitHub does not send a refused one again.
- **A route names its limit** with `config: { limit: 'chat' }`. A test holds the full list, so a route cannot lose its
  limit unnoticed.
- **`GET /ai/models` has only the limit for all routes.** The chat page cannot load without it.
- **IPv6 counts by /64,** because one customer usually has all of it.
- **`@adlc/core` checks addresses itself,** without `node:net`, because it also runs in the browser. A test compares it
  with Node's own check.

## How to run and use it

Nothing to set up for local development. To see a refusal, start the API and run this from a Bash shell:

```bash
for i in $(seq 40); do
  curl -s -o /dev/null -w '%{http_code}\n' -H 'Authorization: Bearer adlc_wrong' http://127.0.0.1:4000/api/v1/me
done
```

The first 30 answers are `401`, and then `429` follows. One call comes back every two seconds, so a slow loop gets a few
more `401`.

- **Behind a proxy:** set `TRUSTED_PROXIES`, and set up the proxy as
  [DEPLOYMENT](../../DEPLOYMENT.md#reverse-proxy) says.
- **Change a number:** edit `ROUTE_LIMITS`, `USER_LIMIT` or `FAILURE_LIMIT` in `rateLimit.ts`, and the table in
  DEPLOYMENT.
- **Limit a new route:** add `config: { limit: … }` to it, and add it to the list in `rateLimit.test.ts`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #132 | Limits per user for chat, repository sync and other expensive routes | `limitUser` and `ROUTE_LIMITS` in `rateLimit.ts`; `config.limit` on 14 routes | `rateLimit.db.test.ts`, "limits … per person"; `rateLimit.test.ts`, "limits the expensive routes" and "limits a person on all routes together" | Done |
| 2 | #132 | Limits per address for requests without a signed-in user, at the API or at the proxy | API: `FailureLimiter`, `bearer.ts`, `webhooks.ts`. Proxy: DEPLOYMENT, Reverse proxy | `rateLimit.db.test.ts`, "refuses an address …"; `webhooks.db.test.ts`; 40 calls to a running API. The proxy part is documentation | Done |
| 3 | #132 | A refused request gets 429 with `Retry-After`, which the web app passes on | `TooManyRequests` and `sendError` in `errors.ts`; `forward.ts` did it already | `rateLimit.test.ts`, "answers 429 with Retry-After"; `session.test.ts`, "passes on when to try again" | Done |
| 4 | #132 | `docs/DEPLOYMENT.md` says what the proxy has to do, including how the client address is passed on | "Reverse proxy" in DEPLOYMENT; `loadTrustedProxies` in `env.ts` | `webhooks.db.test.ts`: `X-Forwarded-For` counts only from a trusted proxy; `env.test.ts` | Done |

## Test report

On Windows, against the hosted development database, on 2026-12-27, for `1670c29`:

| Command | Result |
|---|---|
| `npm run lint`, the type checks, `npm run build` | pass (31 s, 37 s, 17 s) |
| `npx vitest run` | pass: 1,711 tests, 26 of them new (24 s) |
| `npm run test:db` | pass: 501 tests, 6 of them new (168 s) |
| `playwright test`, on a new database that was migrated and seeded twice | pass: 10 tests (262 s). None of 1,199 API requests was refused |
| `npm run db:generate` | pass, and no migration is missing |
| `npm run docs:lint`, `docs:api:check`, `rbac:check`, `vendor:check` | pass |
| `ruff check`, `ruff format --check`, `mypy` | pass |
| `pytest`, with the library of an installed PostgreSQL on `PATH` | pass: 453 tests (15 minutes) |
| `npm audit --audit-level=high`, `uv audit --locked` | pass |
| gitleaks, link check | not installed there, so only in CI |

On the shared development database, `projects.spec.ts` fails: the dashboard shows six projects, and those of earlier test
runs hide "Demo Project". On the new database it passes.

New tests:

- `rateLimit.test.ts`: the burst, the refill, the exact wait, separate keys, forgetting old keys, IPv6 networks, the
  answer, the limit for all routes, and the list of limited routes.
- `rateLimit.db.test.ts`: chat and sync are refused after the last call; a second token does not help; another person is
  not affected; bad tokens block their address and no other; calls of the web app are not held against its address.
- `webhooks.db.test.ts`: wrong signatures block an address, good ones never count, a body that is refused early does
  count, and only a trusted proxy can name another address.
- `env.test.ts`: good and bad values of `TRUSTED_PROXIES`.
- `session.test.ts`: the web app passes on `429` and `Retry-After`.

## Known limitations and follow-ups

- **Sign-in has no limit until a proxy is set up.** v2 has no production deployment yet.
- **The nginx example was not run,** because nginx was not installed. Check it with `nginx -t`.
- **An address over its limit is refused completely,** so a good access token or webhook from the same address has to wait
  up to two seconds for each call. Behind a proxy without `TRUSTED_PROXIES`, that is everyone's address.
- **The counts belong to one API instance** and start again after a restart. More instances need a shared store.
- **There is no budget** for the AI provider, by day or by organization, and no limit on open event streams.
- **The [release notes](../../RELEASE_NOTES.md)** of v0.1.0 still say that requests are not limited. That is true for that
  release.
