---
issue: 45
title: "[Launch] End-to-end smoke path"
url: https://github.com/Rajnish-J/ADLC/issues/45
state: open
labels: [wayfinder:task]
assignees: []
parent: "#62 [Epic] Launch, security and Azure removal"
blocked_by:
  - "#34 [Web] Dashboard, projects and project home"
  - "#29 [Orchestrator] Run lifecycle with durable checkpoints"
  - "#38 [Web] Workflow canvas, runs and approvals"
  - "#35 [Web] Story board, story detail and tasks"
  - "#44 [Extension] Governed runs, MCP server and platform views"
blocking:
  - "#48 [Launch] Remove Azure and legacy code, cut over to v2"
---

# [Launch] End-to-end smoke path

> Generated from GitHub issue [#45](https://github.com/Rajnish-J/ADLC/issues/45). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## Story

As a maintainer, I want an end-to-end smoke path so that I know the rebuild actually works.

## Acceptance criteria

- [ ] Automated test: sign in, create project, create story, start run, approve step, complete.
- [ ] Playwright covers the web path; API test covers the orchestrator path.
- [ ] Runs in CI against the Postgres service.
- [ ] A manual script is documented for the extension harness.
- [ ] Failures produce artifacts (screenshots, logs).

## Notes

This is the release gate for the map.
