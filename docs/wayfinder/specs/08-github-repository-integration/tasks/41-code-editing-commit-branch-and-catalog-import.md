---
issue: 41
title: "[Repo] Code editing, commit, branch and catalog import"
url: https://github.com/Rajnish-J/ADLC/issues/41
state: closed
labels: [wayfinder:task]
assignees: []
parent: "#71 [Spec] GitHub repository integration"
blocked_by:
  - "#7 [Data] Agents, skills, workflows and runs schema"
  - "#26 [API] Repository endpoints (GitHub only)"
  - "#40 [Repo] GitHub provider core"
blocking:
  - "#46 [Launch] Security review"
  - "#73 [Spec] Launch, security and Azure removal"
---

# [Repo] Code editing, commit, branch and catalog import

> Generated from GitHub issue [#41](https://github.com/Rajnish-J/ADLC/issues/41). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a developer, I want to edit code and commit from the web so that small changes do not need a local checkout.

## Acceptance criteria

- [x] Save draft; detect when the branch moved and flag a conflict.
- [x] Review diff, commit with the user as author, push to the viewed branch.
- [x] Create a branch from the current one.
- [x] Import agents and skills from `.claude`, `.github/agents`, `AGENTS.md`, `agent.yaml` and Cursor rules.
- [x] Tests cover conflict, commit and import parsing.

## Notes

Reference: legacy repo commit/draft flow and `packages/core/src/discovery`.
