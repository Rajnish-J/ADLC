---
issue: 61
title: "[Epic] VS Code extension"
url: https://github.com/Rajnish-J/ADLC/issues/61
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#55 [Epic] Authentication and identity"
  - "#58 [Epic] Orchestrator and workflow engine"
  - "#57 [Epic] API gateway"
blocking:
  - "#62 [Epic] Launch, security and Azure removal"
---

# [Epic] VS Code extension

> Generated from GitHub issue [#61](https://github.com/Rajnish-J/ADLC/issues/61). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a developer, I want a VS Code extension so that I can discover agents, run governed workflows in my harness and see platform stories.

## Scope

- extension skeleton and platform PAT sign-in
- agent and skill discovery with catalog sync
- governed runs, MCP server and platform views

## Spec

- [ ] #72

## Child tickets

- [ ] #42 [Extension] Extension skeleton and platform PAT sign-in
- [ ] #43 [Extension] Agent and skill discovery plus catalog sync
- [ ] #44 [Extension] Governed runs, MCP server and platform views

## Acceptance criteria

- [ ] Sign in with a platform PAT, not Microsoft or Azure.
- [ ] Discovery reads the documented project files.
- [ ] A governed run hands steps to the right harness.
- [ ] MCP server binds loopback only.

## Definition of done

All child tickets are closed and the map definition of done is met.
