# Gateway skeleton, identity middleware and SSE bus

## Overview

The API had sign-in, tokens, permissions and an audit log, but no version in its paths, no logs, no check of what it
depends on and no live events. This work adds them, so that the web app, the extension and the endpoints of #20 to #25
share one base. Most of it is the working v1 gateway (tag `legacy-v1`), adapted to the sign-in and permissions of v2.

- Sub-issue: [#19 Gateway skeleton, identity middleware and SSE bus](https://github.com/Rajnish-J/ADLC/issues/19)
- Parent spec: [#68 API gateway](https://github.com/Rajnish-J/ADLC/issues/68)
- Branch: [`feat/gateway-skeleton-sse-bus`](https://github.com/Rajnish-J/ADLC/tree/83743b7e698ee4cf63c309c5ea810e071b2d32ad)

## What was built

### #19 Gateway skeleton, identity middleware and SSE bus (`47f7a05`)

```mermaid
flowchart LR
  B[Browser] -- cookie --> W[Web proxy]
  W -- "/api/v1, bearer" --> H[Identity hook]
  X[Extension] -- "/api/v1, token" --> H
  H --> R[Routes] --> S[Services]
  S -- after commit --> E[Event bus]
  E -- "access checked per event" --> V["GET /api/v1/events"]
```

**Paths.** Every route for signed-in people is under `/api/v1`. The paths without it now answer 404. `/health`,
`/healthz` and `/internal/*` have no prefix.

**Identity.** `requireUser` runs once for the whole `/api/v1` scope and accepts a personal access token or a session
bearer. The dev bypass creates an ordinary session, so the API checks it like any other
([ADR 0006](../../adr/0006-identity-linking-and-session-model.md)).

**Errors.** Every refusal is `{ error, message }`, with optional `details`. This includes unknown routes and bodies that
are not JSON. For `invalid_request` from `parse()`, `details` lists the wrong fields as `{ path, message }`.

**Logging.** The API writes one JSON line per event to standard output. Request headers are not logged. A failure is
logged by name and code only, because a database message can hold personal details.

**Health.** `GET /healthz` checks the database and the orchestrator, for at most 3 seconds each.

| Database | Orchestrator | HTTP status | `status` |
|---|---|---|---|
| up | up | 200 | `ok` |
| up | down | 200 | `degraded` |
| down | any | 503 | `down` |

**Live events.** `GET /api/v1/events` sends `ready` first, then events that hold ids only. Clients fetch what changed.

- Before every delivery the API reads the session or token, the role and the membership from the database. Someone who
  left a project gets no more of its events. A revoked session or token ends the stream.
- A sign of life every 15 seconds keeps proxies from closing the stream, and checks the session or token again. It does
  not extend the session.
- Events arrive in the order they were published. A client that stops reading is disconnected.
- `project.changed` is the only event so far. `PATCH /api/v1/projects/:key` publishes it after the change is saved.

**Web proxy.** The 30-second limit now covers only the opening of an event stream. All other requests keep it. When the
browser leaves, the connection to the API closes too.

## Files changed

| Area | Files |
|---|---|
| Contracts | `v2/packages/contracts/src/`: `events.ts`, `health.ts`, `errors.ts`; `docs/api/contracts.md` (generated) |
| API | `v2/apps/api/src/`: `app.ts`, `server.ts`, `errors.ts`, `health.ts`, `events/bus.ts`, `events/routes.ts` |
| API, existing routes | `audit/routes.ts`, `users/routes.ts`, `projects/`, and in `auth/`: `access.ts`, `bearer.ts`, `sessions.ts`, `tokens.ts`, `routes.ts`, `devRoutes.ts`, `tokenRoutes.ts` |
| Web | `v2/apps/web/src/server/auth/`: `forward.ts`, `getFromApi.ts` |
| Tests | `events/events.db.test.ts`, `events/bus.test.ts`, `health.test.ts`, `errors.test.ts`, contracts `events.test.ts`, web `session.test.ts`; new paths in four existing API tests |

## Decisions

Made by the owner:

- **Port v1's gateway code** instead of writing a new one, and move the existing routes to `/api/v1`.
- **The web proxy is part of this work**, so that browsers can use the stream.
- **Only `ready` and `project.changed`** for now. The tasks that add endpoints add their events.
- **503 only when the database is down.** Sign-in and projects work without the orchestrator, so its outage must not take
  the whole API out of rotation.

Made in the plan the owner approved:

- The error field stays `error` rather than the spec's "code". The orchestrator and the web app already use it.
- No new dependency for validation. `parse()` is v1's helper.
- v1 remembered which projects a connection may see. Here the database is asked every time, so that lost access counts at
  once.

## How to use it

Nothing new to configure and no migration to run. `npm run dev:api` starts the API on `127.0.0.1:4000`. A container needs
another address: `node dist/server.js --host 0.0.0.0`.

```bash
curl http://127.0.0.1:4000/healthz
curl -N -H "Authorization: Bearer $TOKEN" http://127.0.0.1:4000/api/v1/events
```

```text
event: platform
data: {"type":"project.changed","projectKey":"DEMO","action":"updated","actorId":"214c60fe-…"}
```

In the browser, `new EventSource('/api/v1/events')` with a listener for `platform` is enough. After a reconnect, load the
data again, because missed events are not repeated.

To add an endpoint, register its plugin in the `/api/v1` scope of `app.ts`, check the input with `parse(schema, data)`,
and leave permissions to the service. To add an event, extend `PlatformEventSchema` and call `bus.publish()` after the
transaction, never inside it.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #19 | Fastify app with config, structured logging and a shared error envelope | `app.ts`, `server.ts`, `errors.ts` | `errors.test.ts`, `server.test.ts` | Done |
| 2 | #19 | Identity hook supports PAT, session bearer and dev bypass | `requireUser` on the `/api/v1` scope in `app.ts` | `events.db.test.ts`: all three, and 401; `tokens`, `sessions` and `devSignIn` database tests | Done |
| 3 | #19 | In-process event bus and `GET /api/v1/events` SSE with project scoping | `events/bus.ts`, `events/routes.ts`, `canViewProject()` | `events.db.test.ts`, `bus.test.ts` | Done |
| 4 | #19 | `GET /healthz` reports database and orchestrator reachability | `health.ts` | `health.test.ts`; live run | Done |
| 5 | #19 | Contract-first validation with `packages/contracts` schemas | `parse()` in the project, audit and token routes; `safeParse` in the internal routes | `errors.test.ts`; the 400 cases of the project, audit and token tests | Done |
| 6 | #19 | Tests cover auth, error mapping and SSE delivery | | The tests of rows 1 to 3 | Done |
| 7 | #68 | SSE delivers to authorized subscribers only | `events/routes.ts` | `events.db.test.ts`: non-members, another organization, lost membership, revoked session and token | Done |
| 8 | #68 | Every endpoint validates with `packages/contracts` | Existing endpoints do | Waits for #20 to #25 | Open |
| 9 | #68 | Permissions are enforced in services | Existing services do | Waits for #20 to #25 | Open |
| 10 | #68 | Errors use one envelope | The API's own errors do | Orchestrator errors wait for #23 and #24 | Open |

## Test report

Run on Windows, with Postgres 16 and pgvector in a temporary Docker container.

| Command | Result |
|---|---|
| `npm run lint`, `typecheck`, `build` | pass |
| `npm test` | pass: 36 files, 587 tests (8 s) |
| `npm run test:db` | pass: 17 files, 194 tests |
| `db:migrate` and `db:seed`, twice each, on an empty database | pass |
| `npm run db:generate -w @adlc/api` | no new migration |
| API reference check, `npm run docs:lint` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` | pass |
| `pytest`, on Windows | 35 of 36 pass; the known Windows failure below |

- `test_missing_settings_stop_the_service_with_a_message` fails on Windows because it starts Python without `SYSTEMROOT`.
  It failed before this work too. No Python code changed.
- Three unit tests hit their 5-second limit once, when all checks ran at the same time on one laptop. The suite alone
  passed twice.

**Live run** with the real API, orchestrator and web app, signed in as a seeded user: the stream stayed open past 33
seconds through the web app and delivered a project change at once, the API connection closed when the client left,
and `/healthz` turned to `degraded` when the orchestrator stopped.

New tests:

- `events/events.db.test.ts`, over real connections: who may connect, who gets an event, order, lost access, no event for
  a refused or empty change, a stream that does not extend its session, and shutdown with open streams.
- `events/bus.test.ts`: delivery and unsubscribing.
- `health.test.ts`: each combination, a dependency that never answers, and a shared database check.
- `errors.test.ts`: field details, unknown routes, broken and empty JSON, and no credentials or personal details in logs.
- Contracts `events.test.ts`: the event, error and health shapes.
- Web `session.test.ts`: a stream outlives the limit, gives up when it does not open, and ends with the browser.

Existing tests changed only their paths. To run the database tests again: `npm run db:up`, then `npm run test:db` in `v2/`,
with `DATABASE_URL` set.

## Known limitations and follow-ups

- The bus reaches the clients of one API process. Several instances need something between them, such as Postgres
  LISTEN/NOTIFY.
- Each event costs two database queries per open connection in the organization.
- Sign-in, sign-out and lost database connections are still logged as plain text. An existing test expects this for
  sign-in.
- The rest of v1's orchestrator client comes with [#23](https://github.com/Rajnish-J/ADLC/issues/23) and
  [#24](https://github.com/Rajnish-J/ADLC/issues/24).
- No page listens to the events yet. The web app pages are in [#70](https://github.com/Rajnish-J/ADLC/issues/70).
- The port is still fixed at 4000.
