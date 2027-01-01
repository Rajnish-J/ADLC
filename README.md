# ADLC: SDLC agent platform

ADLC is a control plane for AI agents across the software development lifecycle. It covers projects, stories, tasks,
boards, agents, skills, workflows, governed runs, memory, repositories, chat and audit. There is one backend and two
clients: a web app and a VS Code extension.

## Status

**v2 is a rebuild from scratch under `v2/`, and it replaces v1.** v1 is no longer in the working tree. It is
kept at the git tag `legacy-v1` for reference only (`git show legacy-v1:<path>`).

Harness, a separate application whose features move into ADLC ([#212](https://github.com/Rajnish-J/ADLC/issues/212)), is kept in the same way at the tag
`legacy-harness`. In a clone without it, run `git fetch --tags` first. Then read a file with
`git show legacy-harness:<path>`.

What works today:

- **Planning:** projects, members and roles, stories, tasks and boards, with live updates and an audit log.
- **Governed runs:** workflows of agent steps, approvals and quality gates. Runs survive restarts while they wait.
- **Agents, skills and memory** for each project, written on the platform or read from a repository.
- **Context:** each agent step starts with the few pieces of code, tests and decisions that matter for its task.
- **Debugging:** when a test fails in a run, the most likely cause and its evidence, for people and for the coding agent.
- **Recordings:** play a run back step by step, compare two, and try again from any step.
- **Quality:** scorecards from your own runs, fair benchmarks, and rules that no run gets past.
- **Code:** browse, edit and commit to a linked GitHub repository.
- **Chat** with assistants that look things up and prepare changes, with any OpenAI-compatible model.
- **VS Code extension:** hands the steps of a run to your coding agent, and shows your stories.
- **Sign-in** with Google or GitHub, sign-in to VS Code with a yes in the browser, and personal access tokens
  for scripts.

The [release notes](docs/RELEASE_NOTES.md) say what changed since v0.1.0, and since v1. There is no production deployment yet: see
[DEPLOYMENT](docs/DEPLOYMENT.md#open-before-production) for what that still needs.

The stack: npm workspaces, a Fastify + Postgres + Drizzle API, a Next.js web app, a Python 3.12 FastAPI + LangGraph
orchestrator, a TypeScript VS Code extension, and shared `core` and `contracts` packages. The product is
**cloud-agnostic**: no layer depends on one cloud vendor, and hosting, sign-in, AI and repository providers are meant to
be pluggable.

## Quick start

You need Node 24, [uv](https://docs.astral.sh/uv/) and the URL of a hosted Postgres with pgvector. [INSTALL](docs/INSTALL.md) has the details.

```bash
cd v2
npm install
cp .env.example .env   # then set DATABASE_URL in .env
npm run db:migrate && npm run db:seed
npm run dev:api        # then open http://127.0.0.1:4000/health
```

## Documentation

| Document | What it covers |
| --- | --- |
| [INSTALL](docs/INSTALL.md) | Prerequisites, first setup, environment variables, troubleshooting |
| [USAGE](docs/USAGE.md) | Running the services, guides for runs, debugging, recordings and quality, the demo data, schema changes, tests and checks |
| [DEPLOYMENT](docs/DEPLOYMENT.md) | Building, configuring and running v2 outside a laptop, CI and branch protection |
| [Smoke test](docs/SMOKE_TEST.md) | The path that proves v2 works as a whole, automated and by hand |
| [VS Code extension](v2/apps/extension/README.md) | Runs, stories, chat and catalog sync in the editor |
| [Threat model](docs/THREAT_MODEL.md) | What v2 protects, from whom, and what is left to risk |
| [Security review](docs/SECURITY_REVIEW.md) | What was checked before launch, what was fixed and what is open |
| [Architecture decisions](docs/adr/README.md) | Why v2 is built the way it is |
| [API reference](docs/api/contracts.md) | The shared contracts, generated from `v2/packages/contracts` |
| [Release notes](docs/RELEASE_NOTES.md) | What each release brings, and what to know when you come from v1 |
| [What became of Harness](docs/HARNESS_PARITY.md) | Where each feature of the older application is now, and what was left out |
| [Removed in v2](docs/removed-in-v2.md) | What v1 code tied to one cloud vendor was removed, and why |
| [Development log](docs/DEVELOPMENT.md) | One row per shipped piece of v2 work |
| [Wayfinder](docs/wayfinder/README.md) | The v2 plan: map, specs, tasks and what is ready next |

## Contributing

The plan lives in GitHub Issues, and [`docs/wayfinder/`](docs/wayfinder/README.md) is a local copy of it.
`node docs/wayfinder/next.mjs` shows what is ready to start. Work happens on a `feat/` or `fix/` branch cut from
`develop`, and every pull request must pass CI. Before you push, run the checks listed in
[USAGE](docs/USAGE.md#checks).

A change that touches a boundary (auth, RBAC, repository tokens, the orchestrator) needs an
[ADR](docs/adr/README.md) or a docs update.

## Repository layout

| Path | What it is |
| --- | --- |
| `v2/apps/` | `api` (gateway), `web` (Next.js) and `extension` (VS Code). |
| `v2/packages/` | `core` and `contracts`, shared by every app, and `code`, which reads source code. |
| `v2/services/orchestrator/` | The Python orchestrator. |
| `v2/scripts/` | The env loader, the sign-in key generator, the generators of the API reference and the permission file, and the check for vendor names. |
| `v2/e2e/` | The browser tests, the smoke path among them. |
| [`.github/workflows/`](.github/workflows/ci.yml) | GitHub Actions CI. |
| [`docs/`](docs/) | Install, usage and deployment guides, ADRs, the API reference and the development log. |
| [`docs/wayfinder/`](docs/wayfinder/README.md) | Local copy of the v2 plan from GitHub Issues, plus its sync script. |
| [`docs/legacy-v1/`](docs/legacy-v1/) | v1 plans, guides and ADRs (reference only). |
| [`.claude/`](.claude/) | Claude Code agents and skills, including [`/wayfinder`](.claude/skills/wayfinder/SKILL.md) (pinned in `skills-lock.json`), [`/implement`](.claude/skills/implement/SKILL.md) and [`/ship-check`](.claude/skills/ship-check/SKILL.md). |
