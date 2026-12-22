# Foundation and developer platform

## Overview

This gives v2 a working baseline: a local database, one way to load settings, three services that start, versioned
migrations with demo data, and CI. Later tasks add features to it instead of setting it up again.

- Spec: [#64 Foundation and developer platform](https://github.com/Rajnish-J/ADLC/issues/64)
- Sub-issues in this work: [#3](https://github.com/Rajnish-J/ADLC/issues/3) local stack,
  [#4](https://github.com/Rajnish-J/ADLC/issues/4) migrations and seed, [#5](https://github.com/Rajnish-J/ADLC/issues/5) CI
- Done earlier: [#2](https://github.com/Rajnish-J/ADLC/issues/2), see [v2 monorepo scaffold](../v2-monorepo-scaffold/README.md)
- Branch: `feat/foundation-developer-platform`, [PR #79](https://github.com/Rajnish-J/ADLC/pull/79)

## What was built

### #3 Local dev stack, env loading and scripts (`06b580e`)

- **Database:** `v2/docker-compose.yml` runs Postgres 16 with pgvector 0.8.0 on `127.0.0.1:5432`, so it is not reachable
  from the network. `npm run db:up` returns once it is ready.
- **Loader:** `v2/scripts/with-env.mjs` reads `v2/.env` and starts a command with it. Every root script that starts a
  service or uses the database goes through it. Variables that are already set win.
- **Validation:** each service checks its settings before it starts, in `packages/core/src/env.ts` (`@adlc/core/env`) and
  in `services/orchestrator/app/config.py`.
- **Services:** the API (port 4000) and the orchestrator (port 4100) answer `GET /health` and nothing else. #19 and #27
  extend them. The web app checks its settings in `src/instrumentation.ts`, which Next.js runs when the server starts and
  not during a build.

### #4 Drizzle migration and seed harness (`9383e7a`)

- **Schema:** `v2/apps/api/src/db/schema.ts` defines `organizations`, `users`, `projects` and `project_members`, plus the
  enums `org_role` and `project_role`. The database refuses an email that is not lowercase.
- **Commands:** `src/db/cli.ts` runs `migrate` or `seed`. When the database is down or has no tables, it says which
  command to run.
- **Seed:** one organization, `admin@adlc.local` (org admin), `owner@adlc.local`, `developer@adlc.local` and the project
  `DEMO`. It only adds what is missing, so edits survive another run. It does not bring back a project member you removed.
- **Database tests** are named `*.db.test.ts`. Each file creates its own database and drops it afterwards.

### #5 GitHub Actions CI (`db32e3a`)

`.github/workflows/ci.yml` runs on every pull request, and on pushes to `main`, that change `v2/` or the workflow. It has
a JavaScript job with a Postgres service and a Python job. It also fails when `schema.ts` changes without a migration.

## Files changed

| Area | Files |
|---|---|
| Local stack | `v2/docker-compose.yml`, `v2/.env.example`, `v2/scripts/with-env.mjs`, `v2/package.json` |
| Settings | `v2/packages/core/src/env.ts`, `v2/services/orchestrator/app/config.py`, `v2/tests/env-cases.json` |
| API | `v2/apps/api/src/app.ts`, `server.ts` |
| Database | `v2/apps/api/src/db/`, `migrations/`, `drizzle.config.ts` |
| Orchestrator | `v2/services/orchestrator/app/main.py`, `__main__.py`, `pyproject.toml`, `uv.lock` |
| Web | `v2/apps/web/src/instrumentation.ts`, `startup.ts`, `next.config.ts` |
| Test setup | `v2/vitest.config.ts`, `v2/vitest.db.config.ts`, `v2/tsconfig.json`, `v2/tests/workspace.test.ts` |
| CI | `.github/workflows/ci.yml` |
| Docs | `README.md`, `docs/adr/0005-environment-loading.md` |

`v2/package-lock.json` gains 127 packages. None were removed and no existing version changed.

## Architecture and decisions

```mermaid
graph LR
  env["v2/.env"] --> loader["scripts/with-env.mjs"]
  real["Real environment (wins)"] --> loader
  loader --> api["API :4000"]
  loader --> web["Web app :3000"]
  loader --> orchestrator["Orchestrator :4100"]
  loader --> dbcli["db:migrate, db:seed"]
  dbcli --> postgres[("Postgres :5432")]
```

The API and the orchestrator require `DATABASE_URL` but do not connect to the database yet.

| Decision | Choice | Why |
|---|---|---|
| Missing settings (author) | Missing required values stop a service. Unset optional features are logged as not configured. A partly filled group is an error | #3, #64 and #52 describe this differently |
| Service scope (author) | Health check only | The real servers belong to #19 and #27 |
| First tables (author) | The four tables the seed needs, with #6's column names | #6 owns the schema but waits for #4 |
| Catalog defaults (author) | Moved from #4 to #7 | The tables arrive with #7, which waits for #4 |
| Env loading | One launcher, two validators, shared test cases | [ADR 0005](../../adr/0005-environment-loading.md) |
| Database tests | Separate `npm run test:db` | `npm test` keeps working without Docker |
| `AGENTS.md` | Turned off in `next.config.ts` | `next dev` otherwise writes the file into the repository on every start |
| `setup-uv` version | Exact, `v10.4.2` | The action publishes no `v10` tag |

## How to run and use it

You need Node 24 (or 22.13+), Docker, and [uv](https://docs.astral.sh/uv/) for the orchestrator.

```bash
cd v2
npm install
cp .env.example .env
npm run db:up
npm run db:migrate
npm run db:seed
```

Then start each service in its own terminal:

| Command | Address |
|---|---|
| `npm run dev:api` | http://127.0.0.1:4000/health |
| `npm run dev:web` | http://localhost:3000 |
| `npm run dev:orchestrator` | http://127.0.0.1:4100/health |

### Settings

| Variables | Needed |
|---|---|
| `DATABASE_URL`, `ORCHESTRATOR_TOKEN` | Always, by the API and the orchestrator |
| `API_URL`, `WEB_URL`, `ORCHESTRATOR_URL` | Optional; default to the local addresses |
| `AUTH_MODE` | Optional; `dev` or `oauth` (default) |
| `AUTH_SESSION_SECRET` | Optional |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Both or neither |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | Both or neither |
| `AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL` | All or none; `AI_EMBEDDING_MODEL` and `AI_CONTEXT_WINDOW` are extras |
| `REPO_CREDENTIAL_KEY` | Optional |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` | Optional; read by Docker Compose only |

A bad setting stops the service with exit code 1 and a message like this:

```
Invalid environment:
  - DATABASE_URL is required.
  - AI_BASE_URL is required because AI is partly configured.
Set these in the environment or in v2/.env (start from v2/.env.example).
```

To add a variable, change `.env.example`, both validators and `tests/env-cases.json`.

### Changing the schema

1. Edit `v2/apps/api/src/db/schema.ts`.
2. Run `npm run db:generate -w @adlc/api -- --name <what_changed>`.
3. Read the new SQL file in `apps/api/migrations/` and commit it with the schema.
4. Run `npm run db:migrate`.

## Traceability

| # | Source | Criterion | Implementation | Proof | Status |
|---|---|---|---|---|---|
| 1 | #3 | Postgres 16 with pgvector on `127.0.0.1:5432` | `docker-compose.yml` | Running container reports 16.10, pgvector 0.8.0 and that address | Done |
| 2 | #3 | `.env.example` lists every variable | `.env.example` | `env.test.ts` compares it with what the code and Compose read | Done |
| 3 | #3 | One shared loader; real environment wins | `scripts/with-env.mjs` | `with-env.test.ts`; live check on all three services | Done |
| 4 | #3 | Seven root scripts | `v2/package.json` | `workspace.test.ts`; each one was run | Done |
| 5 | #3 | README explains first run and ports | `README.md`, "Run it locally" | Sequence followed in a clean clone | Done |
| 6 | #3 | Clear startup error, not a crash loop | `env.ts`, `config.py` and the three entry points | `env-cases.json` in both languages, `server.test.ts`, `test_service.py`, live check | Done (author's reading of "optional") |
| 7 | #4 | Drizzle Kit config and versioned `migrations/` | `drizzle.config.ts`, `migrations/` | `db:generate` finds nothing to add | Done |
| 8 | #4 | `db:migrate` is safe to re-run | `src/db/migrate.ts` | `migrate.db.test.ts` | Done |
| 9 | #4 | `db:seed` is idempotent, with the listed data | `src/db/seed.ts` | `seed.db.test.ts` | Done |
| 10 | #4 | CI runs migrations and seed on a throwaway Postgres | `ci.yml`, JavaScript job | CI run on the pull request | Done |
| 11 | #4 | Tests assert tables and enums | `migrate.db.test.ts` | The test itself | Done |
| 12 | #5 | Runs on pull requests and `main` for `v2/**` | `ci.yml`, `on` | CI run on the pull request; `actionlint` | Done |
| 13 | #5 | JavaScript job | `ci.yml` | CI run on the pull request | Done |
| 14 | #5 | Python job | `ci.yml` | CI run on the pull request | Done |
| 15 | #5 | Postgres 16 and pgvector service | `ci.yml`, `services` | `test:db` in the CI run | Done |
| 16 | #5 | npm and uv caches | `ci.yml`, `setup-node` and `setup-uv` | Cache steps in the CI run | Done |
| 17 | #5 | Branch protection notes | `README.md`, "Branch protection" | Read through | Done |
| 18 | #64 | A fresh clone installs, migrates, seeds and runs every service | All of the above | Done by hand in a clean clone | Done |
| 19 | #64 | CI is green on a clean pull request | `ci.yml` | CI run on the pull request | Done |
| 20 | #64 | Migrations and seed are idempotent | `src/db/` | Tests in rows 8 and 9; run twice in CI | Done |
| 21 | #64 | No import from the legacy tree | No such imports | `workspace.test.ts` | Done (#2) |

## Test report

Run on 2026-12-22 at `db32e3a` in a clean clone, with Node 24.22.2 and Python 3.12.3, using the commands from `ci.yml`.

| Command | Result | Time |
|---|---|---|
| `npm ci` | Pass | 23.9 s |
| `npm run lint` | Pass | 2.1 s |
| `npm run typecheck` | Pass | 7.4 s |
| `npm test` | 50 of 50 pass, 8 files | 2.0 s |
| `npm run build` | Pass, all 5 packages | 7.3 s |
| `npm run db:migrate` and `db:seed`, twice each | Pass; still 1 organization, 3 users, 1 project, 2 members | 5.3 s |
| `npm run test:db` | 7 of 7 pass, 2 files | 2.2 s |
| Schema has a migration | Pass; an unmigrated change made it fail | 0.8 s |
| `uv sync --locked`, `ruff check`, `ruff format --check` | Pass | 0.5 s |
| `uv run mypy` | Pass, 7 files | 4.5 s |
| `uv run pytest` | 12 of 12 pass | 1.8 s |
| `actionlint` on `ci.yml` | Pass | not recorded |

The [first CI run](https://github.com/Rajnish-J/ADLC/actions/runs/51023478448) on
[PR #79](https://github.com/Rajnish-J/ADLC/pull/79) passed with the same test counts: JavaScript in 52 s, Python in 12 s.

Checked by hand: all three `dev:*` scripts start, answer and stop with Ctrl+C.

| Test file in `v2/` | What it proves |
|---|---|
| `packages/core/src/env.test.ts` | Settings rules, no values in error messages, and `.env.example` is complete and usable |
| `tests/with-env.test.ts` | Real variables win, a missing file is fine, and exit codes are passed on |
| `apps/api/src/server.test.ts` | Health check; missing settings stop the API with a message |
| `apps/api/src/db/migrate.db.test.ts` | Tables, enums, indexes, safe re-run, and lowercase emails only |
| `apps/api/src/db/seed.db.test.ts` | The demo data; a second run changes nothing and keeps edits |
| `tests/workspace.test.ts` (extended) | The new root scripts exist |
| `services/orchestrator/tests/test_config.py` | The same settings cases as TypeScript |
| `services/orchestrator/tests/test_service.py` | Health check; missing settings stop the service with a message |

## Known limitations and follow-ups

- **Catalog defaults** are not seeded yet. The criterion is now in #7.
- **Branch protection is not set up.** The README has the steps. Because of the path filter, a required check stays
  pending on a pull request that does not touch `v2/`.
- **The example `ORCHESTRATOR_TOKEN` is accepted everywhere,** including production. #27 should refuse it there.
- **`AUTH_MODE=dev` is not refused in production yet.** That is part of #13.
- **Hosts and ports are fixed** at `127.0.0.1`, 4000 and 4100. Containers will need them to be configurable (#19, #27).
- **`npm audit` reports 4 moderate advisories,** all from an old esbuild inside `drizzle-kit`, a development-only tool.
- **Sign-in and repo vault variable names** may change with #9 and #49.
- **Not tested:** Node 22.13 (the lowest supported version) and Windows.
