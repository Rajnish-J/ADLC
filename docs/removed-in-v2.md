# Azure removal note

**Status:** v2 has no Azure code. A few v1 helper files in `.claude/` remain until the cutover task
([#48](https://github.com/Rajnish-J/ADLC/issues/48)) deletes them.

This is the only v2 document that names Azure products. Every other doc describes v2 as cloud-agnostic, and the
cutover adds a CI check that keeps it that way.

## Why

v1 worked only with Microsoft. Sign-in needed a Microsoft Entra tenant, chat needed an Azure OpenAI deployment, workflow
gates needed an Azure AI Foundry project, and planning and pull requests went through Azure DevOps. A team without that
whole stack could not run it, and every feature carried two code paths: the Azure one and a fallback stub.

v2 is a greenfield rebuild with one rule here: **no layer may require a particular cloud vendor.** The
[map](wayfinder/map.md) set that rule on 2026-12-21. It replaced the earlier "Azure-free" goal with "cloud-agnostic":
Azure stays a candidate, alongside AWS and GCP, but only behind a provider interface that any vendor can implement. So
the v1 Azure code was removed rather than ported. If Azure comes back, it comes back as one pluggable provider among
several, not as a dependency.

## What was removed

v1 is kept whole at the git tag `legacy-v1`. Read any file with `git show legacy-v1:<path>`.

| Area | v1 (removed) | v2 replacement |
| --- | --- | --- |
| Sign-in | Microsoft Entra ID through MSAL (`@azure/msal-node`, `apps/web/src/server/msal.ts`, `entraSession.ts`, `apps/api/src/entra.ts`); `ENTRA_*` variables | Google and GitHub sign-in with a BFF session ([#66](https://github.com/Rajnish-J/ADLC/issues/66)); the identity ADR from [#9](https://github.com/Rajnish-J/ADLC/issues/9) |
| AI | Azure OpenAI through `@ai-sdk/azure`; `AZURE_OPENAI_*` and `AZURE_DEPLOYMENT_NAME` | One OpenAI-compatible client configured by `AI_*` variables ([ADR 0007](adr/0007-ai-provider.md)) |
| Workflow gates and agents | Azure AI Foundry projects, agents and evaluators (`@azure/ai-projects`, `apps/extension/src/foundry/`) | LangGraph orchestrator with a provider-agnostic gate evaluator ([ADR 0008](adr/0008-orchestrator.md)) |
| Data classification | Microsoft Purview DSPM for AI (preview) | Not in v2, and no replacement is planned yet |
| Telemetry | Azure Monitor OpenTelemetry exporter (`@azure/monitor-opentelemetry-exporter`) | Not decided; any OpenTelemetry exporter can be added later |
| Identity in the extension | `@azure/identity` and `apps/extension/src/auth/azureAuth.ts` | Personal access tokens issued by the platform ([#14](https://github.com/Rajnish-J/ADLC/issues/14)) |
| Boards and work items | Azure Boards integration: `adoClient.ts`, `adoWorkItems.ts`, agent tools for work items, and the `ado_work_items` and `user_ado_tokens` tables | v2's own stories, tasks and boards ([#51](https://github.com/Rajnish-J/ADLC/issues/51)) |
| Repositories and pull requests | Azure Repos remote and Azure DevOps pull requests | GitHub first, through one GitHub App ([ADR 0009](adr/0009-github-integration.md)) |
| CI/CD | `azure-pipelines.yml` | GitHub Actions ([`ci.yml`](../.github/workflows/ci.yml)). The old pipeline is kept at [`legacy-v1/azure-pipelines.yml`](legacy-v1/azure-pipelines.yml) as a reference. |
| Catalog schema | Foundry and Azure fields on agents and workflows | Removed from the v2 schema ([#7](https://github.com/Rajnish-J/ADLC/issues/7)) |

## Still in the tree

These are not part of v2 and do not run in it. They are Claude Code helpers that v1 contributors used. The cutover
([#48](https://github.com/Rajnish-J/ADLC/issues/48)) removes them:

- `.claude/agents/azure-agent/`: agents for Azure Boards sprints, stand-ups, triage, stories and velocity;
- `.claude/scripts/devops/`: Azure DevOps REST helpers for work items and pull requests;
- the Azure DevOps phase of `.claude/WORKFLOW.md`.

## Checking for leftovers

Until #48 adds the CI gate, use this search. It skips this note, `docs/legacy-v1/`, the plan in `docs/wayfinder/`, the
historical records in `docs/dev/` and `docs/research/`, and `.claude/`. It should find only the v2 tests that prove v1
values are rejected, for example `AUTH_MODE=entra`.

```bash
git grep -n -i -E "azure|entra|foundry|msal" -- . ':!docs/removed-in-v2.md' ':!docs/legacy-v1' ':!docs/wayfinder' ':!docs/dev' ':!docs/research' ':!.claude'
```
