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

A greenfield v2 rebuild of the SDLC platform - API gateway, web app, Python orchestrator, VS Code extension and shared packages - delivered as a working, Azure-free product with Google and GitHub sign-in, provider-agnostic AI, and GitHub-only repository integration. v2 lives beside the legacy code under `v2/` and replaces it once parity is proven.

## Notes

- Domain: control plane for AI agents across the software development lifecycle - projects, stories, tasks, boards, agents, skills, workflows, governed runs, memory, repositories, chat and audit.
- Rebuild from scratch. The legacy `apps/`, `packages/`, `services/` and `spike/` trees are reference only and must never be imported by v2.
- Stack: npm workspaces; `apps/api` Fastify + Postgres + Drizzle; `apps/web` Next.js App Router; `services/orchestrator` Python 3.12 FastAPI + LangGraph; `apps/extension` TypeScript VS Code; `packages/core` and `packages/contracts` shared by all.
- Sign-in: Google OAuth and GitHub OAuth only. An env-gated seeded dev bypass is allowed in development and refused in production.
- AI: one OpenAI-compatible client configured by base URL, key and model. No Azure OpenAI, Foundry or Azure-specific env vars.
- Repositories: GitHub only. Azure Repos, Azure Boards and ADO work items are removed.
- CI/CD: GitHub Actions. `azure-pipelines.yml` is removed at cutover.
- Hierarchy: this map's direct children are the execution plan (#75) and 11 feature epics (#53-#63). Each epic's children are one spec issue and its delivery tasks. Open an epic to see its spec and task list.
- Execution plan #75 explains the spec index, the 7 one-week iterations and the order to work them.
- Execution is in scope for this effort: every task is a delivery story, sized to one agent session, with acceptance criteria. This overrides wayfinder's decision-only default.
- Every task lands with tests. Tasks that touch a boundary (auth, RBAC, repo tokens, orchestrator) also land with an ADR or a doc update.
- Reference material: legacy README, `docs/adr/0001`-`0004`, `apps/api/src/db/schema.ts`, `apps/api/src/routes.ts`, `apps/web/src/app`, `packages/contracts/src`.
- Suggested execution order is the blocker graph: Foundation -> Data -> Auth -> AI/API -> Orchestrator/Web/Repo/Extension -> Launch.
- All issues are also tracked in the ADLC GitHub Project.

## Decisions so far

<!-- one line per closed ticket, with a link and a one-line gist -->

## Not yet specified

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

- Azure Entra ID / MSAL / Microsoft sign-in.
- Azure Repos, Azure Boards, ADO work items and the `.claude/scripts/devops` ADO tooling.
- Azure OpenAI, Azure AI Foundry, Foundry evaluators and Azure Monitor/App Insights telemetry.
- Azure Pipelines (`azure-pipelines.yml`) and the private Azure DevOps artifact feed.
- Reusing or importing any legacy v1 code. The legacy tree is reference only.
- Data migration from v1 unless a later ticket explicitly scopes it.
