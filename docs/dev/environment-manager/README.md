# Environment and infrastructure manager

## Overview

Agents lose time on problems that are not in the code: a port in use, a missing variable, a database that does not answer.
A project now describes once what it needs. ADLC checks that on the developer's computer, starts and stops the services, can
hold a run until everything is there, and shows CI and deployments from GitHub. It fills the page **Environments** in every
project.

- Spec: [#188](https://github.com/Rajnish-J/ADLC/issues/188), with [#189](https://github.com/Rajnish-J/ADLC/issues/189),
  [#190](https://github.com/Rajnish-J/ADLC/issues/190), [#191](https://github.com/Rajnish-J/ADLC/issues/191),
  [#192](https://github.com/Rajnish-J/ADLC/issues/192), [#193](https://github.com/Rajnish-J/ADLC/issues/193),
  [#194](https://github.com/Rajnish-J/ADLC/issues/194) and [#195](https://github.com/Rajnish-J/ADLC/issues/195)
- Branch: [`feat/environment-manager`](https://github.com/Rajnish-J/ADLC/tree/feat/environment-manager)
- Decisions: [ADR 0014](../../adr/0014-environments-of-a-project.md). The research is in
  [#189](../../research/189-environment-descriptions-and-isolation.md)
- For people who use it: [check the computer before a run](../../USAGE.md#check-the-computer-before-a-run) and the
  [extension README](../../../v2/apps/extension/README.md#environment)

## What was built

Paths without a folder in front are in `v2/`.

| Sub-issue | Commit | What it added |
| --- | --- | --- |
| #189 Research | `e1fa3a9` | A comparison of Dev Containers, Compose, devbox, mise and others. An own small file is needed, and the GitHub App needs two rights to read |
| #190 Scope | `fd3f6c5` | ADR 0014: where the feature stops, drivers, isolation, secrets and who sees what |
| #191 Description | `1cc690a` | Reader, validator and proposal for `.adlc/environment.yaml` in `packages/core/src/environment/`, contracts, migration `0029`, the permission `environment.configure`, and the file of this repository |
| #192 VS Code | `1052b83`, `7723ca7`, `728120d`, `b34750d`, `5264db7` | Check, start, stop, own environments, the register of started processes, the view and the status bar in `apps/extension/src/environment/`, and the CI job for Windows |
| #193 Run | `fa08031` | Endpoints in `apps/api/src/environments/`, three tools for agents, the wait before the first step, and a failed check as a cause in a diagnosis |
| #194 GitHub | `42f6f88` | CI runs and deployments in `apps/api/src/repos/delivery.ts`, webhooks, and debug sessions from a failed CI run |
| #195 Page | `f686b43` | The page, its settings, and the notice on a run that waits |

Five commits came from the checks for the pull request:

- `7723ca7`: Node 24 calls its main thread "MainThread", and ADLC showed that name for the program behind a port.
- `b34750d`: ADLC said that a port such as 80 was in use, when the person only had no right to open it.
- `728120d`: an older test made a file with quotation marks in its name, which Windows does not allow.
- `5264db7`: another older test gave a run one second to start, which was too short on Windows.
- `87a5ef2`: the secret scan now knows three made-up values of the tests (#191, #193).

## How the parts fit

```mermaid
sequenceDiagram
  participant P as Developer
  participant W as VS Code window
  participant A as API
  participant O as Orchestrator
  P->>W: Starts a run
  W->>O: Run with "check first"
  O-->>W: Waits for the environment
  W->>W: Compares .adlc/environment.yaml with this computer
  W->>A: Result, with names and never values
  A->>O: Not ready
  W-->>P: What is missing, and what to do
  P->>P: Fixes it
  W->>A: Ready
  A->>O: Ready
  O-->>W: First step of the same run
```

| Part | Code |
| --- | --- |
| Reading, checking and proposing the file | `packages/core/src/environment/`: `parse.ts`, `propose.ts`, `versions.ts` |
| Contracts | `packages/contracts/src/`: `environments.ts`, `environmentReports.ts`, `delivery.ts` |
| Tables | `apps/api/migrations/0029_environments.sql`: `computers`, `environment_checks`, `run_environments`, and `runs.environment_check` |
| What a computer has | `apps/extension/src/environment/`: `check.ts`, `computer.ts` |
| Starting, stopping and finding processes again | `services.ts`, `register.ts` in the same folder |
| Questions to the person | `desk.ts`, apart from VS Code, which is only in `index.ts` |
| The wait in a run | `services/orchestrator/app/environments/check.py` and `app/workflows/compiler.py` |
| Test reports of CI | `apps/api/src/repos/ciReport.ts`, with the readers in `packages/core/src/reports/` that the extension uses too |
| The page | `apps/web/src/app/(app)/projects/[key]/environments/` |

## Decisions

The owner of the repository decided these while it was built:

| Question | Decision |
| --- | --- |
| When may a failed CI run start a debug session? | Only when its commit belongs to a run of ADLC. Others link to GitHub |
| Does an own environment get the `.env` file? | It is copied on the computer after a yes, and deleted with the folder |
| When is an own environment offered? | When another run works with the same repository. There is a command as well |
| How is Windows tested? | With a CI job that a pull request does not have to wait for |

Also good to know:

- **A process is known by its number and its start time.** Numbers are given out again. A stop needs both to match.
- **Reading CI uses a token of its own.** An installation without the new rights keeps syncing files as before.
- **CI and deployments have no tables.** The API keeps an answer for about a minute, and a webhook clears it.
- **What VS Code reports is not in the audit log** and has no permission check of a project role. It belongs to the person, and
  every query is limited to them. [ADR 0010](../../adr/0010-role-based-access-control.md) names the exceptions.
- **The readers of test reports moved** from the extension to `packages/core`, with their tests and without a change in what
  they do.

## How to set it up and use it

1. Run `npm run db:migrate` in `v2/`. Migration `0029` only adds.
2. For CI and deployments, give the GitHub App *Actions: read* and *Deployments: read*, and the events *Workflow run* and
   *Deployment status*. The owner of each installation has to accept the new rights.
   [ADR 0009](../../adr/0009-github-integration.md) has the full list. There are no new environment variables.
3. In VS Code, run **ADLC: Propose Environment**, then **ADLC: Check Environment**.

| Endpoint, under `/api/v1` | What it is for |
| --- | --- |
| `/projects/:key/environment` and below | The description, the person's own checks and environments, and the settings |
| `PUT /me/computers/running` | What runs on a computer, from VS Code |
| `GET /projects/:key/delivery` | CI runs and deployments |
| `POST /projects/:key/delivery/ci-runs/:id/debug` | A debug session from a failed CI run |

Agents get `adlc_check_environment`, `adlc_start_services` and `adlc_get_service_logs`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #188 | The page is there in every project, also in one that was just created. | web `environments/page.tsx` | `e2e/environments.spec.ts`: a new project says how to begin | Done |
| 2 | #188 | Two runs that use the same database at the same time give a warning. | `desk.ts`, `register.ts` | `window.test.ts`: warns when another window works with the same database | Done |
| 3 | #188 | A check finds a missing tool, a missing variable, a port in use and a service that does not answer, and says what to do. | `check.ts` | `check.test.ts`: tools, variables, ports, services; `window.test.ts`: says what is missing and what to do | Done |
| 4 | #188 | No value of a variable is ever sent, stored or shown. | `environmentReports.ts`, `variables.ts` | `environments.db.test.ts`: no place for a value; `check.test.ts`: never says a value | Done |
| 5 | #188 | Two runs at the same time use different ports and folders. | `own.ts`, `services.ts` | `services.test.ts`: two environments run at once; `window.test.ts`: an environment of its own | Done |
| 6 | #188 | Nothing starts a container without a clear yes from the person. | `services.ts`, `desk.ts` | `window.test.ts`: containers need a yes of the project and of this computer, with a fake program | Done |
| 7 | #188 | The page shows the CI and deployment state of the default branch. | `repos/delivery.ts`, `DeliveryParts.tsx` | `delivery.db.test.ts`: the newest run of each workflow of the default branch | Done |
| 8 | #189 | A report in `docs/research/` compares the options with a recommendation. | `docs/research/189-*.md` | Read: §1 has the recommendation, §2 to §7 compare | Done |
| 9 | #189 | It says whether an own file is needed at all. | The same report, §1 and §2 | Read: yes, a small one | Done |
| 10 | #189 | It names the exact GitHub permissions. | The same report, §7 | Read: Actions: read, Deployments: read | Done |
| 11 | #189 | Sources are cited. | The same report, §8 | Read; `docs:lint` | Done |
| 12 | #190 | The spec #188 [Spec] Environment and infrastructure manager is changed to what was decided. | Issue #188 | Compared with ADR 0014: the scope of 2026-12-29 is in it | Done |
| 13 | #190 | An ADR in `docs/adr/` records drivers, isolation and the rule for secrets. | `docs/adr/0014-*.md` | Read; `docs:lint` | Done |
| 14 | #190 | Tasks that are not needed are closed, and missing ones are added. | Sub-issues #189 to #195 | Compared with the scope: all are needed, and none is missing | Done |
| 15 | #191 | A description with a value for a secret is refused, with an explanation. | `packages/core` `parse.ts` | `environment.test.ts`: a value of a secret | Done |
| 16 | #191 | The proposal for this repository is right without corrections. | `propose.ts`, `.adlc/environment.yaml` | `environment.test.ts`: is right for this repository | Done |
| 17 | #191 | Unknown fields and circular dependencies of services give clear messages. | `parse.ts` | `environment.test.ts`: messages with lines, services that wait for each other | Done |
| 18 | #191 | Migration, contracts and RBAC tests pass. | `0029_environments.sql`, `rbac.ts` | `migrate.db.test.ts`, contracts tests, `rbac:check` | Done |
| 19 | #192 | Each kind of problem in the spec is found, with tests. | `check.ts` | `check.test.ts` | Done |
| 20 | #192 | Commands run only in a trusted folder, after a confirmation, and again after a change. | `desk.ts` | `window.test.ts`: only after a yes and again after a change, never in a folder that is not trusted | Done |
| 21 | #192 | A crash of VS Code leaves no process behind that cannot be found and stopped later. | `register.ts` | `services.test.ts`: finds what is left and stops it | Done |
| 22 | #192 | A process that ADLC did not start is never stopped. | `register.ts`, `computer.ts` | `services.test.ts`: never stops a process that only has the same number | Done |
| 23 | #192 | No container starts without the setting and a yes. | `services.ts`, `desk.ts` | `window.test.ts`: containers, with a fake program | Done |
| 24 | #192 | It is tested on Windows and Linux. | CI jobs *Windows* and *Node* | Linux: passed. Windows: the CI job passed | Done |
| 25 | #193 | A run whose check fails stops before the first agent step, and says what to fix. | `environments/check.py`, `compiler.py` | `test_environment_check_db.py`, `test_workflow_compiler.py`: starts no step | Done |
| 26 | #193 | After the fix, the same run goes on. | `runner.py` | `test_environment_check_db.py`: the same run goes on after the fix | Done |
| 27 | #193 | A person sees only checks and environments of their own computers. | `environments/service.ts` | `environments.db.test.ts`: shown only to their person | Done |
| 28 | #193 | No answer of a tool or an endpoint has the value of a variable, with a test. | `environmentReports.ts`, `agent.ts` | `environments.db.test.ts`, `window.test.ts`: what the tools say, without a value | Done |
| 29 | #193 | A workflow without the setting runs as before. | `compiler.py` | `test_environment_check_db.py`, and the earlier tests of runs | Done |
| 30 | #194 | The state of the default branch and of each deployment environment is right. | `repos/delivery.ts` | `delivery.db.test.ts`: the page, with a stand-in for GitHub | Done |
| 31 | #194 | Everything is read-only. No permission to write is asked for. | `repos/github.ts` | `github.test.ts`: asks for each right alone, to read | Done |
| 32 | #194 | Missing rights give an explanation and not an empty page. | `explainDeliveryProblem` | `delivery.db.test.ts`: explains what it may not read; `delivery.test.ts` | Done |
| 33 | #194 | A repository without Actions or deployments is a normal case with its own text. | `DeliveryParts.tsx` | `delivery.db.test.ts`: without Actions and deployments as normal | Done |
| 34 | #194 | The ADR for GitHub names the added permissions. | `docs/adr/0009-*.md` | Read | Done |
| 35 | #195 | Each problem on the page says what to do next. | `environments.ts`, `ComputersPart.tsx` | `environments.test.ts`: what is wrong and what to do | Done |
| 36 | #195 | A computer that is offline is shown as offline, with the time of its last check. | `ComputersPart.tsx` | `environments.test.ts`: an offline computer with the time of its last check | Done |
| 37 | #195 | Nobody sees the computers of others. | `environments/service.ts` | `environments.db.test.ts`: whatever the role of the other one | Done |
| 38 | #195 | The names of missing variables are shown, and never a value. | `ComputersPart.tsx`, contracts | `environments.test.ts` (contracts): no place for a value; E2E shows the name | Done |
| 39 | #195 | An E2E test covers a failed check, the fix and a run that goes on. | The whole path | `e2e/environments.spec.ts` | Done |

Tests without a folder are in the part that the sub-issue is about. *Read* means that a person or an agent read the text
against the criterion.

## Test report

2026-12-30, Node 24.24 on Linux, with a Postgres of its own on the test machine. The hosted database was not used.

| Check | Result |
| --- | --- |
| `npm run lint` (ESLint, Prettier) and `npm run typecheck` | Passed |
| `npm test` | 3,101 passed, 1 skipped, in 188 files (70 s) |
| `npm run test:db` | 677 passed in 55 files (58 s) |
| `pytest` | 738 passed (71 s, in four parts) |
| `ruff` and `mypy` | Passed |
| `npm run build` | Passed (39 s) |
| `npm run test:e2e` | 21 passed (5.5 min), one after another as in CI |
| `docs:lint`, `docs:api:check`, `rbac:check`, `vendor:check`, and `db:generate` without a difference | Passed |
| Windows (CI) | 876 passed, 4 skipped, in 52 files. The skipped ones need links, groups of processes or the fake program for containers, which are made for Linux and macOS |

**Run the browser tests one after another.** With three copies of the suite at the same time, a click on a link of a recording
was sometimes lost, in `recordings.spec.ts` and `story.spec.ts`, and also on `develop` without this feature.
`playwright.config.ts` warns of this for tests in parallel, because the servers compile pages on demand.

The new tests, and what they prove:

| Tests | What they prove |
| --- | --- |
| `packages/core/src/environment/environment.test.ts` | The file is read, mistakes name their line, secrets are refused, and the proposal for this repository is right |
| `packages/core/src/reports/reports.test.ts` | Test reports are read as before |
| `packages/contracts/src/environments.test.ts`, `delivery.test.ts` | Safe settings by default, no place for a value, and a next step for every problem |
| `apps/extension/src/environment/*.test.ts` | Each kind of problem, order, ports, consent, stop, and what is left after a crash. They start real processes and use real git repositories |
| `apps/api/src/environments/environments.db.test.ts` | People see only their own computers, and no secret is kept |
| `apps/api/src/repos/delivery.db.test.ts`, `ciReport.test.ts`, `github.test.ts` | The state of CI and deployments, missing rights, and debugging a failed run |
| `services/orchestrator/tests/test_environment_check_db.py` | The run waits, goes on after the fix, and is not changed without the setting |
| `apps/web/.../environments/environments.test.ts` | What each part of the page says |
| `e2e/environments.spec.ts` | A failed check, the fix, and the same run that goes on, in a browser |

Run one again from `v2/`, for example `npx vitest run apps/extension/src/environment`. The files `*.db.test.ts` and the ones
from pytest that end in `_db.py` need `DATABASE_URL`.

## Known limitations and follow-ups

- **Not tried with the real thing:** a VS Code window, a GitHub App with the new rights, and containers. The tests use a stand-in
  for GitHub, and a fake program in place of Docker.
- **Two runs share the database.** ADLC only warns. A database for each run is not in the first version.
- **Stories of a deployment** are found by the commits of runs. After a squash merge, the commit is another one, and the story
  is not found.
- **Stop on the page** acts through the VS Code of this computer. When the services belong to another open window, ADLC only
  says which one.
- **Windows ends services at once.** It has no polite stop for a tree of processes.
