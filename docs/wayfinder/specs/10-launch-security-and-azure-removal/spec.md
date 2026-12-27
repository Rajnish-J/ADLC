---
issue: 73
title: "[Spec] Launch, security and Azure removal"
url: https://github.com/Rajnish-J/ADLC/issues/73
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#16 [Auth] Audit log"
  - "#34 [Web] Dashboard, projects and project home"
  - "#35 [Web] Story board, story detail and tasks"
  - "#38 [Web] Workflow canvas, runs and approvals"
  - "#41 [Repo] Code editing, commit, branch and catalog import"
  - "#44 [Extension] Governed runs, MCP server and platform views"
blocking: []
---

# [Spec] Launch, security and Azure removal

> Generated from GitHub issue [#73](https://github.com/Rajnish-J/ADLC/issues/73). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a maintainer, I want a secure, documented, Azure-free v2 so that I can retire v1 with confidence.

## Goal

Ship v2 as a secure, documented, Azure-free replacement for v1, with a proven end-to-end path and the legacy tree removed.

## In scope

- end-to-end smoke path
- security review and threat model
- README, install, usage, deployment and ADRs
- Azure and legacy removal
- cutover and release notes

## Out of scope

- multi-region deployment
- enterprise procurement documentation
- data migration from v1

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### Smoke path

Sign in, create a project, create a story, start a run, approve a step and complete. Playwright covers the web path; an API test covers the orchestrator path. Runs in CI with artifacts.

### Security

Review OAuth state and PKCE, cookie flags, CSRF, session rotation, PAT hashing, repository token encryption and MCP loopback binding. Dependency audit and secret scanning in CI. Document a threat model for web, API, orchestrator and extension.

### Docs

Rewrite README, INSTALL, USAGE and DEPLOYMENT. Write ADRs for identity and session, AI provider, orchestrator and GitHub integration. Include an Azure removal note.

### Cutover

Delete legacy `apps/`, `packages/`, `services/`, `spike/`, `azure-pipelines.yml`, ADO scripts and the Azure agent folder. Point the root workspace at `v2/`. Add a CI grep gate for azure, entra, foundry and msal outside the removal note. Tag the legacy commit and publish release notes.

## Acceptance criteria

- [x] The smoke path passes in CI.
- [x] Security findings are fixed or ticketed.
- [x] Docs cover run, install, usage and deployment.
- [x] A grep gate proves no Azure reference remains.

## Tasks

- [x] #45 [Launch] End-to-end smoke path
- [x] #46 [Launch] Security review
- [x] #47 [Launch] Documentation and ADRs
- [x] #48 [Launch] Remove Azure and legacy code, cut over to v2

## Risks and open questions

- Cutover is destructive; run it only after the smoke path passes and the owner approves.
