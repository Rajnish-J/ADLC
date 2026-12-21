# Legacy v1 documents

These are the planning and operating docs from **v1**: the Azure AI Foundry-based VS Code extension,
Fastify API, Next.js web app and Python orchestrator. The v1 code was removed from the working tree
before the v2 rebuild. It is kept at the git tag **`legacy-v1`**:

```sh
git show legacy-v1:apps/api/src/db/schema.ts        # read one file
git ls-tree -r --name-only legacy-v1 apps/extension  # list a folder
git worktree add ../adlc-v1 legacy-v1                # full read-only checkout beside this one
```

Links from these docs into `src/...` or `apps/...` point at code that now lives only in that tag.
These docs are **reference only**. The v2 plan is in [`../wayfinder/`](../wayfinder/README.md).

| Doc | What it was |
|---|---|
| [README-v1.md](README-v1.md) | The v1 root README: what each app did, how to run the stack locally, chat assistants, scripts. Its links point at files that now exist only at the tag. |
| [SDLC_WORKFLOW_ORCHESTRATION.md](SDLC_WORKFLOW_ORCHESTRATION.md) | The v1 master plan: product summary, architecture, the five phases, the harvest map from `orka`, and the Foundry reference appendices. |
| [PHASE_1_TASKS.md](PHASE_1_TASKS.md) | Phase 1 task list (T1 to T6): extension scaffold, Azure sign-in, SecretStorage, Foundry project list, build-vs-buy, ADR. |
| [BUILD_VS_BUY.md](BUILD_VS_BUY.md) | T5: what the Microsoft Foundry Toolkit already does versus what to build. Its key finding still holds for v2: cross-ecosystem discovery of `.claude` / `SKILL.md` / `AGENTS.md` and org-specific gate policy are the differentiators. |
| [USAGE.md](USAGE.md) | End-user guide for the v1 extension (discover, evaluate, build workflows, `@sdlc` chat runs). |
| [INSTALL.md](INSTALL.md) | Installing the v1 extension from the private Azure DevOps Artifacts feed. |
| [DEPLOYMENT.md](DEPLOYMENT.md) | Runbook for publishing the v1 extension to that feed. |
| [azure-pipelines.yml](azure-pipelines.yml) | The v1 Azure Pipelines build. It no longer runs (it builds `apps/extension`). Kept as a starting point for Azure CI/CD in the multi-cloud v2. |
| [spike-phase4.md](spike-phase4.md) | Phase 4 hybrid-orchestration spike (Foundry declarative workflows plus an HTTP gate). Superseded by ADR 0003. |
| [adr/0001](adr/0001-phase-1-foundations.md) to [adr/0004](adr/0004-python-orchestrator-service.md) | v1 architecture decisions: Phase 1 foundations, the Phase 4 engine choice, LangGraph as the engine, the Python orchestrator service. |
