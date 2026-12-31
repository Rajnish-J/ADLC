# Azure removal note

**Status:** v2 has no Azure code, and the last v1 helper files are gone since the cutover
([#48](https://github.com/Rajnish-J/ADLC/issues/48)).

This is the only v2 document that names Azure products. Every other doc describes v2 as cloud-agnostic, and a
[CI check](#checking-for-leftovers) keeps it that way.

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
| Sign-in | Microsoft Entra ID through MSAL (`@azure/msal-node`, `apps/web/src/server/msal.ts`, `entraSession.ts`, `apps/api/src/entra.ts`); `ENTRA_*` variables | Google and GitHub sign-in with a BFF session ([#66](https://github.com/Rajnish-J/ADLC/issues/66), [ADR 0006](adr/0006-identity-linking-and-session-model.md)) |
| AI | Azure OpenAI through `@ai-sdk/azure`; `AZURE_OPENAI_*` and `AZURE_DEPLOYMENT_NAME` | One OpenAI-compatible client configured by `AI_*` variables ([ADR 0007](adr/0007-ai-provider.md)) |
| Workflow gates and agents | Azure AI Foundry projects, agents and evaluators (`@azure/ai-projects`, `apps/extension/src/foundry/`) | LangGraph orchestrator with a provider-agnostic gate evaluator ([ADR 0008](adr/0008-orchestrator.md)) |
| Data classification | Microsoft Purview DSPM for AI (preview) | Not in v2, and no replacement is planned yet |
| Telemetry | Azure Monitor OpenTelemetry exporter (`@azure/monitor-opentelemetry-exporter`) | Not decided; any OpenTelemetry exporter can be added later |
| Identity in the extension | `@azure/identity` and `apps/extension/src/auth/azureAuth.ts` | Personal access tokens issued by the platform ([#14](https://github.com/Rajnish-J/ADLC/issues/14)) |
| Boards and work items | Azure Boards integration: `adoClient.ts`, `adoWorkItems.ts`, agent tools for work items, and the `ado_work_items` and `user_ado_tokens` tables | v2's own stories, tasks and boards ([#51](https://github.com/Rajnish-J/ADLC/issues/51)) |
| Repositories and pull requests | Azure Repos remote and Azure DevOps pull requests | GitHub first, through one GitHub App ([ADR 0009](adr/0009-github-integration.md)) |
| CI/CD | `azure-pipelines.yml` | GitHub Actions ([`ci.yml`](../.github/workflows/ci.yml)). The old pipeline is kept at [`legacy-v1/azure-pipelines.yml`](legacy-v1/azure-pipelines.yml) as a reference. |
| Catalog schema | Foundry and Azure fields on agents and workflows | Removed from the v2 schema ([#7](https://github.com/Rajnish-J/ADLC/issues/7)) |

## Removed at the cutover

The v1 code left the tree before v2 was built. These Claude Code helpers stayed until the cutover
([#48](https://github.com/Rajnish-J/ADLC/issues/48)). They were never part of v2:

- `.claude/agents/azure-agent/`: agents for Azure Boards sprints, stand-ups, triage, stories and velocity;
- `.claude/scripts/`: Azure DevOps REST helpers for work items and pull requests, with their example settings in
  `.claude/config/`;
- the Azure DevOps phase of `.claude/WORKFLOW.md`, which now describes planning in GitHub Issues.

## Checking for leftovers

```bash
npm run vendor:check   # from v2/
```

It fails when the path or the content of a file has `azure`, `entra`, `foundry` or `msal` in it, and prints where. CI runs
it on every pull request ([`vendor-names.yml`](../.github/workflows/vendor-names.yml)). It skips:

- this note;
- the records in `docs/legacy-v1/`, `docs/wayfinder/`, `docs/dev/` and `docs/research/`;
- the files listed in [`vendor-names.mjs`](../v2/scripts/vendor-names.mjs). Most are tests that prove that a v1 value is
  refused, for example `AUTH_MODE=entra`. A new file needs its own entry there.
