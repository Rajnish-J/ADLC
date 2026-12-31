---
issue: 188
title: "[Spec] Environment and infrastructure manager"
url: https://github.com/Rajnish-J/ADLC/issues/188
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#151 [Common] Tool groups for coding agents in the extension"
  - "#152 [Common] Navigation and page frame for the new project pages"
  - "#187 [Quality] One story through all the new features, end to end"
blocking: []
---

# [Spec] Environment and infrastructure manager

> Generated from GitHub issue [#188](https://github.com/Rajnish-J/ADLC/issues/188). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a developer, I want my agent to work in an environment that is known to be ready so that time is not lost on ports, missing variables and databases that do not run.

## Goal

Describe once what a project needs to run, check it before a run, start and stop it, and show the state of what is deployed.

**This spec comes last and is not a priority.** It is blocked by the end-to-end test of the other four features on purpose. The request named this feature without details. The owner confirmed the scope below in #190 [Env] Confirm the scope of the environment manager.

**The problem today.** An agent starts the server, the port is in use, it picks another one, the tests look at the old one, and twenty minutes go into a problem that is not in the code.

## In scope

- a description of a project's environment, in the repository
- *Check*: is everything there? With a clear way to fix what is missing
- starting and stopping the project's services on the developer's computer
- an environment of its own for a run, so that two runs do not disturb each other
- the state of CI and deployments, from GitHub, to read
- an Environments page

## Out of scope

- hosting environments, or running customers' code on the platform
- creating, changing or deleting cloud resources
- storing the values of secrets
- replacing Terraform, Kubernetes or a secret manager
- starting a deployment, in the first version

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### How it feels to use

```text
Environment "local" for DEMO                                2 problems

  ok       Node 24.1            wanted: 22.13 or newer
  ok       Packages installed   package-lock.json unchanged
  missing  STRIPE_TEST_KEY      add it to v2/.env; .env.example explains it
  problem  Port 4000 in use     by "node", since 3 hours   [ Use 4010 ]
  ok       Database answers     34 ms
```

The same check runs before a run starts, and an agent can ask for it. That is one answer instead of twenty minutes.

### The description

A file `.adlc/environment.yaml` in the repository, which the extension can propose from `package.json`, `.env.example`, `pyproject.toml` and `docker-compose.yml`:

- tools and versions
- **names** of environment variables, required or not, and never their values
- services: command, port, health check, and what they wait for
- commands for setup, for test data and for cleaning up

### Drivers

- **Processes** are the default: services are started as processes on the developer's computer.
- **Containers** are a second driver that a person has to switch on for each project and computer. The platform never starts Docker by itself. This follows the rule of this repository.
- **An own environment for a run:** a git worktree and free ports. In the first version it has no database of its own: runs share the developer's database, and ADLC warns when two runs use it at once.

### Infrastructure

Read-only, from the linked GitHub repository: the latest CI runs, deployments and their environments, and which commit is where. A failed CI run can start a debug session from #153 [Spec] Agentic testing and debugging.

### Tools for coding agents

| Tool | What it does |
|---|---|
| `adlc_check_environment` | What is ready, what is missing, and how to fix it |
| `adlc_start_services` | Starts the described services and waits until they answer |
| `adlc_get_service_logs` | The last lines of a service |

### Linked with the workflow

- A workflow can ask for a check before the first agent step. A failed check stops the run before any work is lost.
- #153 [Spec] Agentic testing and debugging reads the logs of services started here, and names a failed check as a cause.
- #178 [Spec] Agent quality, benchmarking and governance uses it for the same conditions in every try of a benchmark.

### The Environments page

`/projects/KEY/environments`: the description in readable form, the last check of each computer of the person who looks, running environments of their runs, and the state of CI and deployments.

### Who may do what

Members see the page. A person sees and controls only the environments on their own computer. Leads and owners change the settings of the project.

## Acceptance criteria

- [x] The page is there in every project, also in one that was just created.
- [x] Two runs that use the same database at the same time give a warning.
- [x] A check finds a missing tool, a missing variable, a port in use and a service that does not answer, and says what to do.
- [x] No value of a variable is ever sent, stored or shown.
- [x] Two runs at the same time use different ports and folders.
- [x] Nothing starts a container without a clear yes from the person.
- [x] The page shows the CI and deployment state of the default branch.

## Tasks

- [x] #189 [Env] Research environment descriptions and isolation
- [x] #190 [Env] Confirm the scope of the environment manager
- [x] #191 [Env] Environment description, schema and contracts
- [x] #192 [Env] Check, start and stop environments from VS Code
- [x] #193 [Env] Environment endpoints, tools and the check before a run
- [x] #194 [Env] State of CI and deployments from GitHub
- [x] #195 [Env] Environments page

## Risks and open questions

- This can grow without end. The proposal stays with "check, start, stop, look".
- Projects differ a lot. Processes on Windows, macOS and Linux behave differently.
- Commands from a file in the repository run on the computer. They need a trusted folder and a confirmation, again after each change.
- Reading Actions and deployments may need more rights for the GitHub App than people gave it.

---
_Generated by [Claude Code](https://claude.ai/code)_
