# ADLC: SDLC agent platform

A control plane for AI agents across the software development lifecycle: projects, stories, tasks,
boards, agents, skills, workflows, governed runs, memory, repositories, chat and audit. It has one
backend and two clients, a web app and a VS Code extension.

## Status

**v2 is being rebuilt from scratch.** v1 was removed from the working tree and is kept at the git tag
`legacy-v1` as reference only (`git show legacy-v1:<path>`). v2 lives under `v2/`. So far it holds the
workspace and toolchain; the packages are placeholders until their own tasks fill them in.

Planned v2 stack: npm workspaces, a Fastify + Postgres + Drizzle API, a Next.js web app, a Python 3.12
FastAPI + LangGraph orchestrator, a TypeScript VS Code extension, and shared `core` / `contracts`
packages. The product is designed to be **cloud-agnostic** (Azure, AWS and GCP pluggable).

## Where to start

1. Read [`docs/wayfinder/README.md`](docs/wayfinder/README.md). It explains the plan (map, epics, specs,
   tasks) and the order of work.
2. Do the research tickets first: **#49** GitHub auth and token strategy, and **#50** LangGraph Postgres
   checkpointing and OpenAI-compatible providers.
3. Then continue with the foundation tasks (**#3** onward); **#2** set up the workspace described below.

The plan lives in GitHub Issues. `docs/wayfinder/` is a local copy; refresh it with
`node docs/wayfinder/sync.mjs`.

## Working in `v2/`

Use Node 24 (`v2/.nvmrc`); 22.13 or later also satisfies `engines`.

```bash
cd v2
npm install
npm run typecheck
npm run lint        # ESLint and Prettier; `npm run format` fixes formatting
npm test
npm run build
```

These scripts cover the TypeScript workspaces. The orchestrator is a Python 3.12 project managed with
[uv](https://docs.astral.sh/uv/):

```bash
cd v2/services/orchestrator
uv sync
uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest
```

## Repository layout

| Path | What it is |
|---|---|
| `v2/apps/` | `api` (gateway), `web` (Next.js) and `extension` (VS Code). |
| `v2/packages/` | `core` and `contracts`, shared by every app. |
| `v2/services/orchestrator/` | The Python orchestrator. |
| [`docs/wayfinder/`](docs/wayfinder/) | Local copy of the v2 plan from GitHub Issues, plus its sync script. |
| [`docs/adr/`](docs/adr/) | v2 architecture decision records. |
| [`docs/legacy-v1/`](docs/legacy-v1/) | v1 plans, guides and ADRs (reference only). |
| [`.claude/`](.claude/) | Claude Code agents, skills, workflow guide and Azure DevOps helper scripts. Includes [`/wayfinder`](.claude/skills/wayfinder/SKILL.md) (pinned in `skills-lock.json`), [`/implement`](.claude/skills/implement/SKILL.md) and [`/ship-check`](.claude/skills/ship-check/SKILL.md). |
