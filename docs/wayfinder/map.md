---
issue: 1
title: "Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
url: https://github.com/Rajnish-J/ADLC/issues/1
state: open
labels: [wayfinder:map]
assignees: []
parent: null
blocked_by: []
blocking: []
---

# Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)

> Generated from GitHub issue [#1](https://github.com/Rajnish-J/ADLC/issues/1). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Destination

A greenfield v2 rebuild of the SDLC platform - API gateway, web app, Python orchestrator, VS Code extension and shared packages - delivered as a working, cloud-agnostic product (Azure, AWS and GCP pluggable) with Google and GitHub sign-in first, provider-agnostic AI, and GitHub as the first repository provider. v2 lives under `v2/`; the legacy v1 code was removed from the working tree on 2026-12-21 and is preserved at git tag `legacy-v1`.

## Notes

- Domain: control plane for AI agents across the software development lifecycle - projects, stories, tasks, boards, agents, skills, workflows, governed runs, memory, repositories, chat and audit.
- Rebuild from scratch. The legacy `apps/`, `packages/`, `services/` and `spike/` trees are gone from the working tree; read them at tag `legacy-v1` (`git show legacy-v1:<path>`). v2 never imports them.
- Stack: npm workspaces; `apps/api` Fastify + Postgres + Drizzle; `apps/web` Next.js App Router; `services/orchestrator` Python 3.12 FastAPI + LangGraph; `apps/extension` TypeScript VS Code; `packages/core` and `packages/contracts` shared by all.
- Database: development uses a hosted Postgres (with pgvector) through `DATABASE_URL` in `v2/.env`, on its direct host, not a connection pooler. Docker and Docker Desktop are not used without the owner's permission; `v2/docker-compose.yml` is only a fallback. CI keeps its own Postgres service container. This applies to every spec and task.
- Sign-in: Google OAuth and GitHub OAuth first (more providers pending the multi-cloud decision below). An env-gated seeded dev bypass is allowed in development and refused in production.
- AI: one OpenAI-compatible client configured by base URL, key and model. Cloud-specific providers (Azure OpenAI, Bedrock, Vertex) pending the multi-cloud decision below.
- Repositories: GitHub first. Azure Repos / Boards and other providers pending the multi-cloud decision below.
- CI/CD: GitHub Actions. The v1 `azure-pipelines.yml` is kept at `docs/legacy-v1/` as a starting point for Azure CI/CD.
- Hierarchy: this map's direct children are the execution plan (#75) and 11 specs (#64-#74). Each spec's sub-issues are its delivery tasks. There is no epic level.
- Execution plan #75 explains the spec index, the single undated sprint and the order to work them.
- Execution is in scope for this effort: every task is a delivery story, sized to one agent session, with acceptance criteria. This overrides wayfinder's decision-only default.
- Every task lands with tests. Tasks that touch a boundary (auth, RBAC, repo tokens, orchestrator) also land with an ADR or a doc update.
- Reference material: `docs/legacy-v1/` (v1 README, plans, ADRs 0001-0004) and, at tag `legacy-v1`, `apps/api/src/db/schema.ts`, `apps/api/src/routes.ts`, `apps/web/src/app`, `packages/contracts/src`.
- Local mirror: `docs/wayfinder/` (regenerate with `node docs/wayfinder/sync.mjs`).
- Suggested execution order is the blocker graph: Foundation -> Data -> Auth -> AI/API -> Orchestrator/Web/Repo/Extension -> Launch.
- All issues are also tracked in the ADLC GitHub Project.

## Decisions so far

<!-- one line per closed ticket, with a link and a one-line gist -->

## Not yet specified

- **Multi-cloud support (decided 2026-12-21: Azure stays; AWS and GCP to follow).** Which layers become provider-pluggable (sign-in, AI provider, repos/boards, CI/CD, hosting, telemetry) and which providers ship first. Affects specs #66, #67, #71 and #73.
- Deployment target and packaging (cloud vs on-prem, containers, Helm).
- Multi-organization and enterprise SSO beyond Google/GitHub.
- Billing, quotas and usage metering for AI calls.
- Real-time collaborative editing on boards and the workflow canvas.
- Notification channels (email, Slack, Teams).
- Cross-project search and saved views.
- Importing existing v1 data into v2 (probably out of scope; decide before launch).
- Advanced evaluation datasets and custom evaluators.
- Audit export to SIEM.
- Internationalization and accessibility conformance level.
- Extension marketplace publishing and auto-update.

## Out of scope

- Reusing or importing any legacy v1 code. The legacy tree is reference only.
- Data migration from v1 unless a later ticket explicitly scopes it.
