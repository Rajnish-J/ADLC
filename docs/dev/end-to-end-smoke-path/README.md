# End-to-end smoke path

## Overview

One path now proves that v2 works as a whole: sign in, create a project, create a story, start a run, approve a step,
complete. Before this, each part had its own tests, but the API was tested against a fake orchestrator and the
orchestrator against a fake API, and no test took one story all the way. This path is the release gate of v2: the legacy
code goes only after it passes ([#48](https://github.com/Rajnish-J/ADLC/issues/48)).

- Sub-issue: [#45 End-to-end smoke path](https://github.com/Rajnish-J/ADLC/issues/45), with all its criteria met.
- Parent spec: [#73 Launch, security and Azure removal](https://github.com/Rajnish-J/ADLC/issues/73)
- Branches: `feat/end-to-end-smoke-path`, pull request [#130](https://github.com/Rajnish-J/ADLC/pull/130);
  `fix/smoke-path-approval-card`, pull request [#131](https://github.com/Rajnish-J/ADLC/pull/131); and
  [`fix/smoke-path-local-run`](https://github.com/Rajnish-J/ADLC/tree/fix/smoke-path-local-run)
- Guide for running it, with the manual script: [Smoke test](../../SMOKE_TEST.md)

## What was built

### #45 End-to-end smoke path

[#130](https://github.com/Rajnish-J/ADLC/pull/130) (`572de08` on `develop`) brought:

- **A web test.** A person signs in, creates a project and a story, approves a plan and completes the story, all in the
  browser.
- **An API test.** A client with only an access token takes the same path on the real API and orchestrator. It also checks
  what each agent is given, that nothing is handed out while a plan waits, and what the finished run holds.
- **Evidence of a failure.** Screenshots, traces, and the output of all four servers.
- **A manual script** for a real coding agent in VS Code, which no automated test covers.

[#131](https://github.com/Rajnish-J/ADLC/pull/131) (`330810c`) repaired the web test. #130 was merged while its CI was
still running, and the `Browser` job then failed: the run page shows the approval question in the approval card and again
in the events, and the test allowed one match. It now looks inside the card.

The last part (`7228b44`) is the local run. Windows Smart App Control blocks `libpq`, the PostgreSQL client library that
comes with the database driver of the orchestrator (`psycopg`), so the orchestrator did not start on the development
machine. The driver also accepts the `libpq` of an installed PostgreSQL when its `bin` folder is on `PATH`. With that,
both tests pass there, with the real orchestrator and the hosted database. The guides now say how.

No product code changed in any of the three parts.

## Files changed

| Area | Files |
|---|---|
| Tests (new) | `v2/e2e/smoke-web.spec.ts`, `v2/e2e/smoke-api.spec.ts` |
| Helpers (new) | `v2/e2e/vscodeWindow.ts` plays a VS Code window, `v2/e2e/withLog.ts` keeps the output of a server |
| Helpers (changed) | `v2/e2e/linkedRepository.ts` exports `databaseUrl()` |
| Setup | `v2/playwright.config.ts`: screenshots and server logs. `v2/package.json`: `test:smoke` |
| CI | `.github/workflows/ci.yml`: when the `Browser` job uploads its artifacts |
| Docs | `docs/SMOKE_TEST.md` (new), `docs/USAGE.md`, `docs/INSTALL.md` (troubleshooting) |

## Architecture and decisions

```mermaid
sequenceDiagram
  participant T as Test: person
  participant V as Test: VS Code window
  participant A as Web app and API
  participant O as Orchestrator
  T->>A: sign in, create a project and a story
  V->>A: open a window, start a run on the story, claim it
  A->>O: start, claim
  V->>A: next step
  O-->>V: plan the story
  V->>A: hand in the plan
  T->>A: approve
  O-->>V: do it, with the approved plan
  V->>A: hand in the work, then the review
  O-->>A: completed
  T->>A: see it completed, move the story to done
```

Decisions made by the author:

| Question | Decision |
|---|---|
| How the web test starts its run, as the web app has no button for it | The test plays the VS Code window. No new feature |
| What the API test covers | The real API with the real orchestrator, not the orchestrator alone |
| Where the whole path is verified | In CI, and on the development machine since `7228b44` |
| The criterion about a local run | Stayed open until the path had run locally with the real orchestrator |
| How to get past the blocked library | Use the one of an installed PostgreSQL, and document it. The orchestrator does not look for it by itself, which would be product code outside the issue |
| Two other browser tests that fail locally | Recorded below, not changed here |

Choices made on the way:

- **The window uses the extension's own API client** (`PlatformClient`), so the tests notice when the extension and the
  API no longer agree. The window closes and its token is revoked at the end, also after a failure.
- **The workflow is Quick fix.** Story delivery has a quality gate, which needs an AI provider in the orchestrator.
- **CI uploads the artifacts unless the job was cancelled.** Before, a test that passed on its second try left nothing.
- **Logs are written by a small wrapper**, as Playwright can only print the output of a server or drop it.

## How to run and use it

Commands run in `v2/`, with the [environment](../../INSTALL.md) set up and the database migrated and seeded.

```bash
npm run test:smoke   # the two smoke tests
npm run test:e2e     # all browser tests, as in CI
```

On Windows with Smart App Control, put the `bin` folder of an installed PostgreSQL on `PATH` first, as the guide says.

There are no new environment variables. The [guide](../../SMOKE_TEST.md) says where a failure leaves its files, and has
the manual script.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #45 | Automated test: sign in, create project, create story, start run, approve step, complete | `smoke-web.spec.ts`, `smoke-api.spec.ts`, `vscodeWindow.ts` | Both pass in the `Browser` job of [run 52080084016](https://github.com/Rajnish-J/ADLC/actions/runs/52080084016) | Done |
| 2 | #45 | Playwright covers the web path; API test covers the orchestrator path | As 1 | As 1, with the real orchestrator | Done |
| 3 | #45 | Runs in CI against the GitHub Actions Postgres service, and locally against the hosted Postgres in `DATABASE_URL` | `ci.yml`, `test:smoke` | CI: as 1. Locally: both pass on Windows with the real orchestrator, see the [test report](#test-report) | Done |
| 4 | #45 | A manual script is documented for the extension harness | `docs/SMOKE_TEST.md` | `npm run docs:lint` and the link check. Nobody has carried the script out yet | Done |
| 5 | #45 | Failures produce artifacts (screenshots, logs) | `playwright.config.ts`, `withLog.ts`, `ci.yml` | The failed [run 52078548458](https://github.com/Rajnish-J/ADLC/actions/runs/52078548458) uploaded a screenshot, traces and four logs. No secrets were found in the logs | Done |
| 6 | #73 | The smoke path passes in CI | As 1 | As 1 | Done |

The one open criterion of #73, the grep gate for Azure, belongs to [#48](https://github.com/Rajnish-J/ADLC/issues/48).

## Test report

On Windows on 2026-12-27, for `7228b44`, against the hosted development database and with the `libpq` of PostgreSQL 17:

| Command | Result |
|---|---|
| `npm run test:smoke` | pass: 2 tests (1.5 min), with the real orchestrator |
| `npm run test:e2e` | 8 of 10. Both smoke tests pass. `projects.spec.ts` and `catalog-memory.spec.ts` failed, see below |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass |
| `npm test` | pass: 1,629 tests in 110 files |
| `npm run test:db`, in four shards | pass: 495 tests in 39 files |
| `pytest`, in eight parts | pass: 453 tests |
| `ruff check`, `ruff format --check`, `mypy` | pass |
| `npm run db:migrate` and `db:seed`, each twice; `db:generate` | pass, no new migration |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `npm audit --audit-level=high`, `uv audit --locked` | pass |

The secret scan and the link check were left to CI.

In CI on 2026-12-27, for `330810c`, the `Browser` job passed: 10 tests, none retried (2.1 min).

New tests:

- `e2e/smoke-web.spec.ts`: a story goes from sign-in through an approved run to done, in the browser.
- `e2e/smoke-api.spec.ts`: the API and the orchestrator take a story through an approved run, for a client with a token.

## Known limitations and follow-ups

- The manual script has not been carried out with a real coding agent yet.
- `events.db.test.ts` failed now and then against the hosted database before this work, and passed in the last run. Its
  waits end after one second, which is probably too short for that database. CI is not affected.
- `code-chat.spec.ts:39` was flaky in CI before this work: a text it looks for can be on the page twice.
- `projects.spec.ts` fails on a development database with many projects: the dashboard shows six, and "Demo Project" is
  then not among them. It fails every time on the shared development database, and passes in CI on a fresh one.
- `catalog-memory.spec.ts:66` is flaky: "No skills yet" can be on the page twice for a moment, as in `code-chat.spec.ts`.
  It failed once in the full local run and then passed twice.
- Vitest finds no tests when it is started from a path with a small drive letter (`c:\...`). Start it from `C:\...`.
