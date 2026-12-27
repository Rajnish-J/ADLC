---
issue: 72
title: "[Spec] VS Code extension"
url: https://github.com/Rajnish-J/ADLC/issues/72
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#14 [Auth] Personal access tokens for the extension"
  - "#21 [API] Stories, tasks and boards endpoints"
  - "#23 [API] Catalog endpoints"
  - "#30 [Orchestrator] Harness assignment protocol"
blocking: []
---

# [Spec] VS Code extension

> Generated from GitHub issue [#72](https://github.com/Rajnish-J/ADLC/issues/72). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a developer, I want a VS Code extension so that I can discover agents, run governed workflows in my harness and see platform stories.

## Goal

Let a developer discover project agents and skills, run governed workflows inside their harness and see platform stories without leaving VS Code.

## In scope

- extension skeleton and VSIX packaging
- platform URL and PAT sign-in
- agent and skill discovery
- catalog sync
- governed run client
- loopback MCP server
- per-harness configuration
- platform stories view and chat participant

## Out of scope

- Microsoft, Entra, Foundry or Azure sign-in
- running the workflow engine inside the extension
- marketplace publishing

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### Auth

Sign in with the platform URL and a personal access token. The status bar shows connection state. All Microsoft, Entra and Foundry auth code is deleted.

### Discovery

Read `.claude/agents`, `.claude/skills/*/SKILL.md`, `.github/agents`, `AGENTS.md`, `agent.yaml` and Cursor rules. Group by source, diagnose invalid files and deduplicate identical definitions. Sync pushes the catalog to the platform.

### Runs

Request and claim a run, open the browser handoff link, and serve the loopback MCP tools: next step, submit plan, complete step and memory. Per-harness MCP and hook configuration; basic file checkpoints for other harnesses. A handoff ends the turn.

### Views

Platform stories view and chat participant use the same API as the web.

## Acceptance criteria

- [x] Sign in with a platform PAT, not Microsoft or Azure.
- [x] Discovery reads the documented project files.
- [x] A governed run hands steps to the right harness.
- [x] MCP server binds loopback only.

## Tasks

- [x] #42 [Extension] Extension skeleton and platform PAT sign-in
- [x] #43 [Extension] Agent and skill discovery plus catalog sync
- [x] #44 [Extension] Governed runs, MCP server and platform views

## Risks and open questions

- Harness support differs; document what each reports.
- VS Code version requirements for MCP are still to verify.
