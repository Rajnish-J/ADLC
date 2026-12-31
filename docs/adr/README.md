# Architecture decision records (v2)

One file per decision: `NNNN-short-title.md`, numbered from `0005` so v2 ADRs don't collide with the
v1 ones in [`../legacy-v1/adr/`](../legacy-v1/adr/).

Per the v2 map, any task that touches a boundary (auth, RBAC, repo tokens, the orchestrator) comes
with an ADR here or a doc update.

Suggested sections: **Status**, **Context**, **Decision**, **Consequences**, **Alternatives
considered**.

A *proposed* ADR records the intended design before the code exists. The task that builds it accepts the ADR, or
replaces it if the design changes.

## Index

| ADR | Decision | Status | Accepted by |
| --- | --- | --- | --- |
| [0005](0005-environment-loading.md) | Environment loading and validation | accepted | [#3](https://github.com/Rajnish-J/ADLC/issues/3) |
| [0006](0006-identity-linking-and-session-model.md) | Identity linking and session model | accepted | [#9](https://github.com/Rajnish-J/ADLC/issues/9) |
| [0007](0007-ai-provider.md) | One OpenAI-compatible AI provider | accepted | [#52](https://github.com/Rajnish-J/ADLC/issues/52), with [#50](https://github.com/Rajnish-J/ADLC/issues/50) |
| [0008](0008-orchestrator.md) | Python orchestrator on LangGraph with Postgres checkpoints | accepted | [#27](https://github.com/Rajnish-J/ADLC/issues/27) to [#32](https://github.com/Rajnish-J/ADLC/issues/32), with [#50](https://github.com/Rajnish-J/ADLC/issues/50) |
| [0009](0009-github-integration.md) | One GitHub App for sign-in and repository access | accepted | [#11](https://github.com/Rajnish-J/ADLC/issues/11) and [#40](https://github.com/Rajnish-J/ADLC/issues/40), from [#49](https://github.com/Rajnish-J/ADLC/issues/49) |
| [0010](0010-role-based-access-control.md) | Role-based access control | accepted | [#15](https://github.com/Rajnish-J/ADLC/issues/15) |
| [0011](0011-evidence-of-a-run.md) | Evidence of a run: what is captured, redacted and kept | accepted | [#149](https://github.com/Rajnish-J/ADLC/issues/149), built by [#150](https://github.com/Rajnish-J/ADLC/issues/150) |
| [0012](0012-replay-of-a-run.md) | Replay of a run: play back, restore, try again | accepted | [#174](https://github.com/Rajnish-J/ADLC/issues/174), built by [#175](https://github.com/Rajnish-J/ADLC/issues/175) |
| [0013](0013-quality-measures-and-policies.md) | Quality: measures, fair benchmarks and policies | accepted | [#179](https://github.com/Rajnish-J/ADLC/issues/179), built by [#180](https://github.com/Rajnish-J/ADLC/issues/180) to [#186](https://github.com/Rajnish-J/ADLC/issues/186) |
| [0014](0014-environments-of-a-project.md) | Environments of a project: check, start, stop and look | accepted | [#190](https://github.com/Rajnish-J/ADLC/issues/190), built by [#191](https://github.com/Rajnish-J/ADLC/issues/191) to [#195](https://github.com/Rajnish-J/ADLC/issues/195) |
| [0015](0015-coding-agent-in-vs-code.md) | A coding agent of ADLC's own, in VS Code | accepted | [#213](https://github.com/Rajnish-J/ADLC/issues/213), to be built by [#225](https://github.com/Rajnish-J/ADLC/issues/225) to [#229](https://github.com/Rajnish-J/ADLC/issues/229) |
| [0016](0016-several-ai-providers.md) | Several AI providers, with keys in the app. Changes 0007 | accepted | [#213](https://github.com/Rajnish-J/ADLC/issues/213), to be built by [#214](https://github.com/Rajnish-J/ADLC/issues/214) and [#215](https://github.com/Rajnish-J/ADLC/issues/215) |
| [0017](0017-mcp-servers-and-web-access.md) | MCP servers and web access | accepted | [#213](https://github.com/Rajnish-J/ADLC/issues/213), to be built by [#219](https://github.com/Rajnish-J/ADLC/issues/219) to [#222](https://github.com/Rajnish-J/ADLC/issues/222) |
| [0018](0018-stored-values-of-variables.md) | Stored values of environment variables. Changes 0014 | accepted | [#213](https://github.com/Rajnish-J/ADLC/issues/213), to be built by [#234](https://github.com/Rajnish-J/ADLC/issues/234) |
