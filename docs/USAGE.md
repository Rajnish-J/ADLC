# Use ADLC v2

This covers the day-to-day work on a development copy: running the services, the demo data, changing the schema and
the contracts, and running the checks. Set up the copy with [INSTALL](INSTALL.md) first. Every command runs from `v2/`
unless the text says otherwise.

v2 is at an early stage. This page describes what works today, and each **Planned** note links the spec that adds
the rest.

## Run the services

The database is the hosted Postgres in `DATABASE_URL` ([INSTALL](INSTALL.md)), so there is nothing to start for it. Start
each service in its own terminal:

| Command | Service | Address | What it does today |
| --- | --- | --- | --- |
| `npm run dev:api` | API gateway (Fastify) | `http://127.0.0.1:4000` | Sign-in, tokens, projects, the audit log, the AI model list and live events under `/api/v1`. `GET /healthz` reports the database and the orchestrator |
| `npm run dev:orchestrator` | Orchestrator (FastAPI) | `http://127.0.0.1:4100` | `GET /health` returns `{"status":"ok","service":"adlc-orchestrator"}` |
| `npm run dev:web` | Web app (Next.js) | `http://localhost:3000` | Sign-in, a dashboard, your projects with search and create, a home for each project, your account and access tokens. Needs the API and, to sign in, the [auth settings](INSTALL.md) |

`dev:api` and `dev:web` build the shared packages first and reload when the code changes. `dev:orchestrator` runs
uvicorn with `--reload`. Each service checks its environment before it starts and lists anything missing
([ADR 0005](adr/0005-environment-loading.md)). On startup each service also logs which optional features are not
configured.

### VS Code extension

`npm run package:extension` builds `apps/extension/adlc-extension-<version>.vsix`. The first run downloads the packaging
tool. Install the file with `code --install-extension <file>`, or with **Extensions: Install from VSIX** in VS Code 1.101
or later.

1. Create a token in the web app under **Settings → Access tokens**.
2. Run **ADLC: Sign In** in VS Code. Enter the address of the API (`http://127.0.0.1:4000` in development), then the
   token. An address that is not on your own computer needs `https`.
3. The status bar shows the connection. **ADLC: Open Web App** opens the web app, and **ADLC: Sign Out** revokes the
   token.

There are no views yet. More in the [feature docs](dev/extension-pat-sign-in/README.md).

### Planned

- AI assistants, chat and memory search with any OpenAI-compatible model:
  [#67](https://github.com/Rajnish-J/ADLC/issues/67).
- The API routes for projects, stories, catalog, workflows and runs: [#68](https://github.com/Rajnish-J/ADLC/issues/68).
- The workflow engine with durable runs and approvals: [#69](https://github.com/Rajnish-J/ADLC/issues/69).
- The web app pages: [#70](https://github.com/Rajnish-J/ADLC/issues/70).
- GitHub repository integration: [#71](https://github.com/Rajnish-J/ADLC/issues/71).
- Extension discovery, views, governed runs and the MCP server: [#72](https://github.com/Rajnish-J/ADLC/issues/72).

## Demo data

`npm run db:seed` adds:

- the organization **Demo Organization** (`demo`);
- three users: `admin@adlc.local` (organization admin), `owner@adlc.local` and `developer@adlc.local`;
- the project **Demo Project** (key `DEMO`), with the owner and the developer as members and a default board;
- the built-in agents (Planner, Implementer, Tester, Reviewer and PR Author) and the built-in workflows, such as
  **Story delivery**.

Running the seed again changes nothing, except that it updates the built-in agents and workflows to match the code. No
one can edit those in the platform. `AUTH_MODE=dev` in `.env` is for picking one of these seeded users once sign-in
exists.

## Change the database schema

The schema is `apps/api/src/db/schema.ts` (Drizzle ORM). After you change it:

```bash
npm run db:generate -w @adlc/api   # writes a new SQL migration to apps/api/migrations/
npm run db:migrate
```

Commit the new migration with the schema change. CI regenerates the migrations and fails if that produces anything
uncommitted. Never edit a migration that has already been merged.

## Change the contracts

`packages/contracts/src/` holds the zod schemas that the API, the web app and the extension share. The database enums
are built from the same lists. After you change a contract, regenerate the API reference and commit it:

```bash
npm run docs:api          # rewrites ../docs/api/contracts.md
```

The reference lists every exported schema with its fields, types and doc comments, plus the JSON Schema that zod
derives from it. A `/** doc comment */` above an export or a property becomes its description. `npm test` and the
CI `Docs` job fail when the committed reference is out of date.

## Checks

Run these before you push. CI runs the same ones.

```bash
# TypeScript workspace, from v2/
npm run lint             # ESLint and Prettier; `npm run format` fixes formatting
npm run typecheck
npm test                 # unit tests, no database needed
npm run test:db          # database tests; needs `DATABASE_URL`, with the right to create databases
npm run test:e2e         # browser tests; needs uv, a migrated and seeded database, and `npx playwright install chromium` once
npm run test:smoke       # only the two browser tests that take a story from sign-in through a run to done
npm run build
npm audit --audit-level=high   # known vulnerabilities in the packages

# Docs, from v2/
npm run docs:lint        # markdownlint over README.md, docs/*.md, docs/adr and docs/api
npm run docs:api:check   # fails if docs/api/contracts.md is out of date

# Orchestrator, from v2/services/orchestrator
uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest
uv audit --locked        # known vulnerabilities in the packages
```

Each database test file creates its own database and drops it afterwards, so `test:db` never touches your development
data. `test:e2e` does: it signs in as a seeded user and creates projects on every run.
[Smoke test](SMOKE_TEST.md) says where a failure leaves its screenshots and logs, and has the manual script for a coding
agent in VS Code.
