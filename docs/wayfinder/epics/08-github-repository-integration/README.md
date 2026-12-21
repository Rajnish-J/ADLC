---
issue: 60
title: "[Epic] GitHub repository integration"
url: https://github.com/Rajnish-J/ADLC/issues/60
state: open
labels: [wayfinder:task]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#54 [Epic] Data model and shared contracts"
  - "#55 [Epic] Authentication and identity"
  - "#63 [Epic] Research and technical spikes"
blocking:
  - "#62 [Epic] Launch, security and Azure removal"
---

# [Epic] GitHub repository integration

> Generated from GitHub issue [#60](https://github.com/Rajnish-J/ADLC/issues/60). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a developer, I want GitHub repository integration so that I can link a repo, browse the code and commit a small change from the platform.

## Scope

- GitHub-only provider core: token vault, URL parsing, mirror sync
- code editing, commit, branch and catalog import

## Spec

- [ ] #71

## Child tickets

- [ ] #40 [Repo] GitHub provider core
- [ ] #41 [Repo] Code editing, commit, branch and catalog import

## Acceptance criteria

- [ ] Only github.com URLs are accepted.
- [ ] Tokens are validated before save and encrypted at rest.
- [ ] No Azure Repos code or fields remain.
- [ ] Conflicting drafts are flagged, not overwritten.

## Definition of done

All child tickets are closed and the map definition of done is met.
