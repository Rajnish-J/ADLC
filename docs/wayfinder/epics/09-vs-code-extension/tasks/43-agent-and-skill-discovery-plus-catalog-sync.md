---
issue: 43
title: "[Extension] Agent and skill discovery plus catalog sync"
url: https://github.com/Rajnish-J/ADLC/issues/43
state: open
labels: [wayfinder:task]
assignees: []
parent: "#61 [Epic] VS Code extension"
blocked_by:
  - "#7 [Data] Agents, skills, workflows and runs schema"
  - "#23 [API] Catalog endpoints"
  - "#42 [Extension] Extension skeleton and platform PAT sign-in"
blocking: []
---

# [Extension] Agent and skill discovery plus catalog sync

> Generated from GitHub issue [#43](https://github.com/Rajnish-J/ADLC/issues/43). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want agent and skill discovery in VS Code so that project definitions appear on the platform.

## Acceptance criteria

- [ ] Discover `.claude/agents`, `.claude/skills/*/SKILL.md`, `.github/agents`, `AGENTS.md`, `agent.yaml` and Cursor rules.
- [ ] Tree view groups by source; invalid files show a diagnostic.
- [ ] Sync pushes the catalog to the platform.
- [ ] Deduplicate identical definitions.
- [ ] Tests cover each adapter and a malformed file.

## Notes

Reference: legacy `src/discovery` and `packages/core/src/discovery`.
