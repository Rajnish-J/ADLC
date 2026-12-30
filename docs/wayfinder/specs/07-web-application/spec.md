---
issue: 70
title: "[Spec] Web application"
url: https://github.com/Rajnish-J/ADLC/issues/70
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#10 [Auth] Google OAuth sign-in"
  - "#11 [Auth] GitHub OAuth sign-in"
  - "#16 [Auth] Audit log"
  - "#17 [AI] Specialist assistant framework"
  - "#20 [API] Projects and members endpoints"
  - "#21 [API] Stories, tasks and boards endpoints"
  - "#22 [API] Memory endpoints"
  - "#23 [API] Catalog endpoints"
  - "#24 [API] Runs, approvals and SSE"
  - "#25 [API] Profile, settings and org endpoints"
  - "#26 [API] Repository endpoints (GitHub only)"
  - "#29 [Orchestrator] Run lifecycle with durable checkpoints"
blocking: []
---

# [Spec] Web application

> Generated from GitHub issue [#70](https://github.com/Rajnish-J/ADLC/issues/70). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a team member, I want a web application so that I can manage projects, stories, workflows, code and chat without leaving the browser.

## Goal

Give admins, owners, leads, developers and viewers one web app for projects, stories, workflows, code, chat and settings.

## In scope

- app shell, auth pages and design system
- dashboard and projects
- story board and detail
- members, settings, activity and audit
- agents, skills and memory
- workflow canvas, runs and approvals
- code browser, connections, chat and work items

## Out of scope

- native mobile apps
- offline mode
- a second design system

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### Shell

Next.js App Router with sidebar, top bar, responsive layout and design tokens. Login offers Google and GitHub plus a dev picker in dev mode. Routes are protected by the session provider.

### Work

Dashboard shows my stories, recent runs and project cards. Project home tabs cover stories, workflow, agents, code, members, memory, activity and settings. The board supports drag transitions with optimistic updates and SSE refresh.

### Admin and catalog

Members table with role changes. Project settings for name, key, archive and allowed harnesses. Activity feed and audit table. Catalog lists with source badges and enable or disable controls. Memory list, create and search.

### Workflow and code

Read-only canvas first, then edit mode for agent, harness, skills, condition and gate nodes. Run detail with steps, timeline, events, evaluations and approvals. Monaco code view with edit, draft, diff, commit and branch. Git connections for GitHub tokens. Chat with streaming, specialist switching, drafts and approval cards.

## Acceptance criteria

- [ ] Sign in with Google and GitHub from the browser.
- [ ] Core journey works: project, story, run, approve.
- [x] Controls are permission-gated.
- [x] Shell is responsive and accessible.

## Tasks

- [x] #33 [Web] App shell, auth pages and design system
- [x] #34 [Web] Dashboard, projects and project home
- [x] #35 [Web] Story board, story detail and tasks
- [x] #36 [Web] Members, settings, activity and audit
- [x] #37 [Web] Agents, skills and memory
- [x] #38 [Web] Workflow canvas, runs and approvals
- [x] #39 [Web] Code browser, connections, chat and work items

## Risks and open questions

- The canvas is the highest-complexity UI; prototype before edit mode.
- Monaco is served locally, no CDN.
