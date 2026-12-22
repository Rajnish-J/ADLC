# ADLC: SDLC agent platform

A control plane for AI agents across the software development lifecycle: projects, stories, tasks,
boards, agents, skills, workflows, governed runs, memory, repositories, chat and audit. It has one
backend and two clients, a web app and a VS Code extension.

## Status

**v2 is being rebuilt from scratch.** v1 was removed from the working tree and is kept at the git tag
`legacy-v1` as reference only (`git show legacy-v1:<path>`). v2 lives under `v2/`. So far it holds the
workspace, the toolchain and a local development stack. The API and the orchestrator only answer a health check, and
the web app shows one page, until their own tasks fill them in.

Planned v2 stack: npm workspaces, a Fastify + Postgres + Drizzle API, a Next.js web app, a Python 3.12
FastAPI + LangGraph orchestrator, a TypeScript VS Code extension, and shared `core` / `contracts`
packages. The product is designed to be **cloud-agnostic** (Azure, AWS and GCP pluggable).

## Where to start

1. Read [`docs/wayfinder/README.md`](docs/wayfinder/README.md). It explains the plan (map, specs,
   tasks) and the order of work.
2. Do the research tickets first: **#49** GitHub auth and token strategy, and **#50** LangGraph Postgres
   checkpointing and OpenAI-compatible providers.
3. Then continue with the foundation tasks (**#3** onward); **#2** set up the workspace described below.

The plan lives in GitHub Issues. `docs/wayfinder/` is a local copy; refresh it with
`node docs/wayfinder/sync.mjs`.

## Run it locally

You need Node 24 (`v2/.nvmrc`), Docker, and [uv](https://docs.astral.sh/uv/) for the orchestrator.

```bash
cd v2
npm install
cp .env.example .env
npm run db:up              # starts Postgres and waits until it is ready
npm run db:migrate
npm run db:seed
```

Then start each service in its own terminal:

| Command | Service | Address |
|---|---|---|
| `npm run dev:api` | API | http://127.0.0.1:4000/health |
| `npm run dev:web` | Web app | http://localhost:3000 |
| `npm run dev:orchestrator` | Orchestrator | http://127.0.0.1:4100/health |
| `npm run db:up` | Postgres 16 with pgvector | `127.0.0.1:5432` |

`npm run db:down` stops the database and keeps its data. If port 5432 is taken, change both `POSTGRES_PORT` and
`DATABASE_URL` in `.env`.

Every service reads `v2/.env`, and variables already set in your shell win over it. A missing required value stops the
service with a message that names it. Optional features (sign-in, AI, repo vault) are off until you set their variables.
[ADR 0005](docs/adr/0005-environment-loading.md) has the full rules.

## Working in `v2/`

Node 22.13 or later also satisfies `engines`.

```bash
cd v2
npm install
npm run typecheck
npm run lint        # ESLint and Prettier; `npm run format` fixes formatting
npm test
npm run test:db     # needs the database (npm run db:up)
npm run build
```

The database schema is `v2/apps/api/src/db/schema.ts`. After changing it, run `npm run db:generate -w @adlc/api` and commit
the new file in `v2/apps/api/migrations/`. `db:migrate` and `db:seed` are safe to run again. The seed adds one organization,
an admin, two demo users, a demo project with a board, and the built-in agents and workflows.

These scripts cover the TypeScript workspaces. The orchestrator is a Python 3.12 project managed with
[uv](https://docs.astral.sh/uv/):

```bash
cd v2/services/orchestrator
uv sync
uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest
```

## Continuous integration

[`ci.yml`](.github/workflows/ci.yml) runs on every pull request, and on pushes to `main`, that change `v2/` or the workflow
itself. It has two jobs:

- **JavaScript:** lint, type-check, test and build, then migrations, seed and database tests against Postgres 16 with
  pgvector.
- **Python:** ruff, mypy and pytest for the orchestrator.

### Branch protection

This is not set up yet. In **Settings → Rules → Rulesets**, add a ruleset for `develop` and `main` that:

- requires a pull request before merging,
- requires the status checks `JavaScript` and `Python`,
- blocks force pushes and deletions.

A pull request that changes nothing under `v2/` does not start the workflow, so its required checks stay pending and it
cannot be merged. Either allow administrators to bypass the ruleset for those pull requests, or remove the `paths` filter
from `pull_request` before you require the checks.

## Repository layout

| Path | What it is |
|---|---|
| `v2/apps/` | `api` (gateway), `web` (Next.js) and `extension` (VS Code). |
| `v2/packages/` | `core` and `contracts`, shared by every app. |
| `v2/services/orchestrator/` | The Python orchestrator. |
| [`.github/workflows/`](.github/workflows/) | GitHub Actions CI. |
| [`docs/wayfinder/`](docs/wayfinder/) | Local copy of the v2 plan from GitHub Issues, plus its sync script. |
| [`docs/adr/`](docs/adr/) | v2 architecture decision records. |
| [`docs/legacy-v1/`](docs/legacy-v1/) | v1 plans, guides and ADRs (reference only). |
| [`.claude/`](.claude/) | Claude Code agents, skills, workflow guide and Azure DevOps helper scripts. Includes [`/wayfinder`](.claude/skills/wayfinder/SKILL.md) (pinned in `skills-lock.json`), [`/implement`](.claude/skills/implement/SKILL.md) and [`/ship-check`](.claude/skills/ship-check/SKILL.md). |
