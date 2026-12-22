# Orchestrator service skeleton and schema parity

## Overview

The orchestrator is the Python service that will own the workflow catalog and run governed workflows as LangGraph
graphs. This work turns the placeholder in `v2/services/orchestrator` into a service the gateway can call:

- shared-token auth on every route except `/health`;
- an async database engine;
- SQLAlchemy Core mirrors of the tables it reads;
- a parity test that keeps those mirrors equal to the Drizzle schema;
- a Docker image.

Links:

- Sub-issue: [#27 FastAPI service skeleton and schema parity](https://github.com/Rajnish-J/ADLC/issues/27)
- Parent spec: [#69 Orchestrator and workflow engine](https://github.com/Rajnish-J/ADLC/issues/69). This work covers
  **only #27**. #28 to #32 are still to do: spec models and compiler, run lifecycle, harness protocol, catalog ownership
  and the gate evaluator.
- Branch: [`feat/orchestrator-service-skeleton`](https://github.com/Rajnish-J/ADLC/tree/feat/orchestrator-service-skeleton), [PR #88](https://github.com/Rajnish-J/ADLC/pull/88)

No business route exists yet. #31 adds the first gateway routes (catalog) and #29 the run routes. Both build on the
router, the auth and the mirrors from here.

## What was built

### #27 FastAPI service skeleton and schema parity (`cc8e242`)

**The app (`app/main.py`)**

- `create_app(config=None)` builds the FastAPI app. With no config, the lifespan reads the environment when the app
  starts, which is how `python -m app` runs it through uvicorn's factory mode. Tests pass a `Config` directly.
- On startup the lifespan stores the config on `app.state.config` and creates the async engine. On shutdown it disposes
  of the engine.
- `/health` is unchanged and needs no token, so Docker and the gateway's own health check can reach it.
- `HttpError` (`app/errors.py`) becomes a JSON response in the gateway's envelope, `{error, message[, details]}`. The
  gateway turns it back into its own error with the same status, code and message.
- `gateway_router()` returns an `APIRouter` whose routes all require the gateway's auth. Every later route goes on one.

**Shared-token auth (`app/security.py`)**

`require_gateway` is a FastAPI dependency. It returns a `Caller(user_id)` when the request has:

| Header | Rule | If wrong |
|---|---|---|
| `x-adlc-internal-token` | equals `ORCHESTRATOR_TOKEN`, compared with `hmac.compare_digest` | 401, "This service only answers the platform gateway." |
| `x-adlc-user-id` | a UUID, the user the gateway signed in | 401, "Sign in required." |

The user is not looked up in the database yet, and project access is not checked. Both come with the first routes that
need them (#31).

**Database (`app/db/`)**

- `engine.py`: one async SQLAlchemy engine per process, on psycopg 3. `DATABASE_URL` (`postgres://` or `postgresql://`)
  is rewritten to `postgresql+psycopg://`. The engine connects on first use, so the service starts without reaching
  the database.
- `tables.py`: SQLAlchemy Core mirrors of `users`, `projects` and `project_members`, with the `org_role` and
  `project_role` enums (`create_type=False`: the API's migrations own every type). Foreign keys are declared only
  between mirrored tables.

**Schema parity (`tests/test_schema_parity.py`)**

The test finds the newest entry in `apps/api/migrations/meta/_journal.json` and loads that Drizzle snapshot. For every
mirrored table it checks:

- the table exists;
- every mirrored column exists, with the same type, following the Types table in `SCHEMA.md`;
- nullability matches `notNull`;
- the primary key matches, composite keys included;
- the enum values match the snapshot's `enums`.

It needs no database. The CI JavaScript job already fails when `schema.ts` changes without a new migration and
snapshot, so the newest snapshot always describes `schema.ts`.

**Entry point and image**

- `python -m app` gains `--host` (default `127.0.0.1`). `--reload` works as before, now through argparse.
- `Dockerfile`:
  - base image `python:3.12-slim`, with uv 0.14.0 copied in;
  - dependencies installed from `uv.lock` (`--locked --no-dev`) in their own layer;
  - runs as a non-root user (uid 10001), exposes 4100, has a health check against `/health`;
  - starts with `python -m app --host 0.0.0.0`.
- `.dockerignore` keeps the virtual environment, caches, tests and `.env` out of the image.
- `npm run dev:orchestrator` already existed and needs no change.

**Dependencies**

`sqlalchemy[asyncio]>=2.1.10` (with greenlet) and `psycopg[binary]>=3.3.10`, locked in `uv.lock`.

## Files changed

| Area | Files |
|---|---|
| App | `app/__init__.py`, `app/__main__.py`, `app/main.py`, `app/errors.py`, `app/security.py` |
| Database | `app/db/__init__.py`, `app/db/engine.py`, `app/db/tables.py` |
| Tests | `tests/test_schema_parity.py`, `tests/test_security.py`, `tests/test_main.py` |
| Packaging | `Dockerfile`, `.dockerignore`, `pyproject.toml`, `uv.lock` |
| Docs | `SCHEMA.md`, this page, `docs/DEVELOPMENT.md` |

All paths are under `v2/services/orchestrator/` except the last two docs: 16 files, +658 / −9 in the implementation
commit.

## Architecture and decisions

```mermaid
flowchart LR
  web[Web app / extension] --> api[API gateway apps/api]
  api -- "x-adlc-internal-token<br/>x-adlc-user-id" --> orch[Orchestrator<br/>FastAPI :4100]
  orch -- SQLAlchemy Core<br/>psycopg 3 --> db[(Postgres)]
  api -- Drizzle, owns migrations --> db
  snap[Drizzle snapshot<br/>migrations/meta] -. parity test .-> orch
```

Decisions the author made during `/implement`:

| Decision | Chosen | Rejected |
|---|---|---|
| How to check parity | Against the newest Drizzle snapshot. Runs in the existing CI Python job with no database. | Reflecting a live database, as v1 did, which needs Postgres and migrations in the Python job. |
| How far auth goes | Token and user-id header. The database lookup and RBAC come with #31. | Loading the user now, which needs a database to test. |
| How Docker sets the host | A `--host` flag on `python -m app`. | An `ORCHESTRATOR_HOST` setting, which would change the env contract shared with the API (`tests/env-cases.json`). |
| Header names | `x-adlc-internal-token` and `x-adlc-user-id`, the v2 name of v1's `x-sdlc-*`. | — |

Background: [legacy ADR 0004](../../legacy-v1/adr/0004-python-orchestrator-service.md) set up the v1 orchestrator (one
database, Drizzle as the only migration owner, Python mirrors with a parity test). ADR 0008 in
[#47](https://github.com/Rajnish-J/ADLC/issues/47) records the v2 decision.

## How to run and use it

Settings come from `v2/.env` (start from `v2/.env.example`). `DATABASE_URL` and `ORCHESTRATOR_TOKEN` are required.

```bash
# from v2/
npm run dev:orchestrator            # http://127.0.0.1:4100, reloads on change
curl http://127.0.0.1:4100/health   # {"status":"ok","service":"adlc-orchestrator"}

# the image
docker build -t adlc-orchestrator services/orchestrator
docker run -p 4100:4100 -e DATABASE_URL=postgres://... -e ORCHESTRATOR_TOKEN=... adlc-orchestrator
```

Adding a route the gateway calls:

```python
from typing import Annotated
from fastapi import Depends
from app.main import gateway_router
from app.security import Caller, require_gateway

router = gateway_router()

@router.get("/things")
async def list_things(caller: Annotated[Caller, Depends(require_gateway)]) -> list[dict[str, str]]:
    ...
# in create_app: app.include_router(router)
```

Mirroring another table: add it to `app/db/tables.py` and set its "Python mirror" column in `SCHEMA.md`. The parity test
picks it up without changes. A column type the test does not know fails with a message to add it to the mapping and to
`SCHEMA.md`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #27 | FastAPI app with health, config and shared-token auth | `app/main.py`, `app/security.py`, `app/errors.py`, `app/config.py` (existing) | `test_service.py::test_health`, `test_security.py` (7 tests), `test_config.py` | Done |
| 2 | #27 | SQLAlchemy Core mirrors for the tables it uses | `app/db/tables.py` (`users`, `projects`, `project_members`, the tables `SCHEMA.md` assigns to #27), `app/db/engine.py` | `test_schema_parity.py`; mypy strict | Done |
| 3 | #27 | A parity test compares the Python mirror with the Drizzle schema | `tests/test_schema_parity.py` | 8 tests pass; a deliberate type change and nullability change in the mirror both make it fail | Done |
| 4 | #27 | Dockerfile and `dev:orchestrator` script | `Dockerfile`, `.dockerignore`, `--host` in `app/__main__.py`; `dev:orchestrator` in `v2/package.json` (existing) | Image builds; container is healthy, non-root, `/health` ok; it exits with the settings message when unset. `dev:orchestrator`'s command serves `/health` on Linux. `test_main.py` | Done |
| 5 | #27 | Tests and lint pass under the CI Python job | the whole service | `uv sync --locked`, ruff, ruff format, mypy, pytest: all pass on Linux (see the test report) | Done |
| 6 | #69 | A run survives an orchestrator restart | — | — | Open (#29) |
| 7 | #69 | Every node runs as a real LangGraph node | — | — | Open (#28) |
| 8 | #69 | Per-step harness pinning works | — | — | Open (#30) |
| 9 | #69 | Gate verdicts are stored without Foundry | — | — | Open (#32) |

#27: 5 of 5 done. The spec's own criteria wait for its other sub-issues.

## Test report

The checks ran on the branch at `cc8e242`, exported with `git archive` into Linux containers that match the CI jobs:
`python:3.12-slim` with uv 0.14.0, and `node:24` with `pgvector/pgvector:0.8.0-pg16`.

| Job | Command | Result |
|---|---|---|
| Python | `uv sync --locked` | pass |
| Python | `uv run ruff check .` | pass |
| Python | `uv run ruff format --check .` | pass, 16 files |
| Python | `uv run mypy` (strict) | pass, 15 files |
| Python | `uv run pytest` | **30 passed** (2 s) |
| JavaScript | `npm ci` | pass |
| JavaScript | `npm run lint` | pass |
| JavaScript | `npm run typecheck` | pass |
| JavaScript | `npm test` | **170 passed**, 15 files (includes `schema.test.ts`, which reads `SCHEMA.md`) |
| JavaScript | `npm run build` | pass |
| JavaScript | `db:migrate` + `db:seed`, twice | pass |
| JavaScript | `npm run test:db` | **59 passed**, 7 files |
| JavaScript | `db:generate`, then no change in `apps/api/migrations` | pass |
| Image | `docker build`, then run with settings | healthy, `/health` ok, user `orchestrator` |
| Image | `docker run` without settings | exits, listing `DATABASE_URL` and `ORCHESTRATOR_TOKEN` |

New tests:

- `test_schema_parity.py`
  - `test_the_latest_snapshot_is_read`: the newest snapshot loads and at least one table is mirrored.
  - `test_columns_match[users|projects|project_members]`: names, types and nullability equal Drizzle's.
  - `test_primary_key_matches[...]`: single and composite primary keys equal Drizzle's.
  - `test_enum_values_match`: `org_role` and `project_role` hold the same values in the same order.
- `test_security.py`
  - `test_the_gateway_gets_the_caller`: the right token and a UUID user id reach the route.
  - `test_other_callers_are_refused[...]`: no token, a wrong token, no user, or a malformed user each give a 401 in the
    envelope.
  - `test_health_needs_no_token`: `/health` stays open.
  - `test_the_app_reads_the_environment_when_it_starts`: with no config passed, the lifespan reads it from the
    environment.
- `test_main.py`: the host defaults to `127.0.0.1`; `--host` and `--reload` are parsed; the URL gets the psycopg driver.

Rerun from `v2/services/orchestrator`: `uv sync --locked && uv run ruff check . && uv run ruff format --check . && uv run
mypy && uv run pytest`.

On Windows, these checks fail on the author's machine for a reason outside the code. A Windows Application Control
policy blocks `pytest.exe`, mypy's compiled modules and psycopg's `pq` DLL inside `.venv`. The same policy makes
`npm run dev:orchestrator` stop at startup there. Use `uv run python -m pytest`, Docker, or allow the folder in the
policy. Two tests also fail on Windows at this branch's base: `with-env.test.ts`, fixed on develop by #83 and #85, and
`test_missing_settings_stop_the_service_with_a_message`, which passes an empty environment without `SYSTEMROOT`. Linux
CI is unaffected.

## Known limitations and follow-ups

- No user lookup and no project RBAC yet: the caller is only a validated user id (#31).
- No business routes: catalog (#31), runs, approvals and checkpoints (#29), harness assignments (#30), gate (#32).
- `/health` reports only that the process is up, not whether the database is reachable.
- `python -m app` now rejects unknown arguments (argparse); before, it ignored them. Only `--reload` was ever used.
- The branch was cut before #83, #84 and #85 merged into develop. It merges without conflicts and the three mirrored
  tables are unchanged there. `SCHEMA.md` and `docs/DEVELOPMENT.md` may need a quick rebase.
