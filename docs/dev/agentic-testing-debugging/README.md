# Agentic testing and debugging

## Overview

When a test fails in a run, ADLC now finds the likely cause by itself. It collects what happened around the failure, puts
it in order, and shows the causes with the evidence for each. The person sees this on the **Debug** page. The coding agent
gets the same answer through its tools. A quality gate can ask for passing tests, and sends the agent back with the
diagnosis when they fail.

- Spec: [#153 Debug](https://github.com/Rajnish-J/ADLC/issues/153), part of the plan
  [#147](https://github.com/Rajnish-J/ADLC/issues/147)
- Branch: `feat/agentic-testing-debugging`, pull request [#198](https://github.com/Rajnish-J/ADLC/pull/198)
- Rules: [ADR 0008](../../adr/0008-orchestrator.md) for the diagnosis, [ADR 0011](../../adr/0011-evidence-of-a-run.md) for
  evidence

## What was built

| Task | Commit | What it does |
|---|---|---|
| [#154](https://github.com/Rajnish-J/ADLC/issues/154) | `24ef80d` | [Research](../../research/154-test-reports-and-evidence-sources.md) on test reports, traces, logs and flaky tests |
| [#155](https://github.com/Rajnish-J/ADLC/issues/155) | `6613904` | Tables and contracts for test runs, debug sessions and diagnoses |
| [#156](https://github.com/Rajnish-J/ADLC/issues/156) | `e8e23e9` | The extension runs the tests, reads five kinds of reports, and collects logs, console errors and failed requests |
| [#157](https://github.com/Rajnish-J/ADLC/issues/157) | `3f07e80` | A LangGraph graph builds the timeline and ranks the causes, with fixed rules and optionally with a model |
| [#158](https://github.com/Rajnish-J/ADLC/issues/158) | `dd1580a` | Endpoints, and four tools for coding agents |
| [#159](https://github.com/Rajnish-J/ADLC/issues/159) | `e8cf34f` | Gates that ask for tests, and the template **Implement, test and fix** |
| [#160](https://github.com/Rajnish-J/ADLC/issues/160) | `05647ae` | The same failure in other runs, what was learned from it, and flaky tests |
| [#161](https://github.com/Rajnish-J/ADLC/issues/161) | the commit with this page | The Debug page, the test settings, and links from a run |

### The Debug page (#161)

- **The list** has filters for status, story and your own runs. A second view lists flaky tests with their numbers.
- **A failure** shows the likely causes first. A number next to a cause opens exactly that piece of evidence below it.
- **What a person can do:** say which cause was right, or that none was, mark it as solved, dismiss it, look for the cause
  again, run the tests again in VS Code, and open the run or its recording. The page of recordings comes with
  [#176](https://github.com/Rajnish-J/ADLC/issues/176) and says so until then.
- **It says what is missing and why:** no AI analysis, content that was deleted or never stored, and sources that sent
  nothing.
- **The page of a run** links each failure by the name of its likely cause. A failed run without one has the button
  **Find out why it failed**.
- **Test settings** are on the settings page of the project, for the owner and leads. **Propose from the repository** reads
  `package.json` and `pyproject.toml` of the linked repository. It proposes only what starts one test runner that ADLC
  knows, and says where it found it. Nothing is saved until a person does so.

## Decisions

- **The proposals come from the web app, not from the extension** as the spec first said. The person who may save the
  settings sees them there, and no command has to be sent from a computer to the platform.
- **A link that runs tests always asks first,** also for a command that was agreed to before. Any website can hold such a
  link. It works only in the window that works on that run.
- **The likely cause has no picture for its confidence,** only words. A sign of three small bars could not be read.
- **A solved failure becomes a proposal for the memory** when the person leaves the box checked. The dialog says that every
  member can read it.

## Limits

- With rules alone, the right cause is among the first three in 84% of the 44 prepared cases, but only in 67% of 12 cases
  that were written afterwards. The goal is 80%. How well a model does was not measured.
- Proposals look only at the root of the repository, not at the packages of a monorepo.
- A test is known by its name. A renamed test starts without a history.

## Traceability

Every criterion is met.

| # | Source | Criterion | Test / proof |
|---|---|---|---|
| 1 | #153 | The page is in every project, also a new one | `e2e/debug.spec.ts`, "a new project has the page …" |
| 2 | #153 | A failing test leads to a session without anyone asking | `test_diagnosis_db.py`, "a failed test run opens one session …" |
| 3 | #153 | The timeline connects a test with its request and log line | `test_diagnosis.py`, "connects by the path and otherwise by the time" |
| 4 | #153 | Every cause cites evidence that exists | `test_diagnosis.py`, "a cause with unknown evidence is dropped" |
| 5 | #153 | A gate refuses failing tests and tests of older code | `test_gate_tests_db.py`; `test_tests_check.py` |
| 6 | #153 | The implementing step gets the diagnosis | `test_gate_tests_db.py`, "failed tests send the run back with the diagnosis" |
| 7 | #153 | Results and timeline work without AI | `test_diagnosis.py`, "without a provider the rules answer"; `e2e/debug.spec.ts` |
| 8 | #153 | The right cause is in the first three in 80% of at least 20 cases | 84% of 44, checked by `test_diagnosis.py`. See Limits for the 12 later cases |
| 9 | #154 | Report with a table of fields, samples, recommendation, sources | `docs/research/154-…`; `v2/tests/reports/` |
| 10 | #155 | Migration, contracts and Python mirrors | migrations `0018` to `0021`; `test_schema_parity.py` |
| 11 | #155 | Deleting a run deletes its sessions, tests and diagnoses | `db/runs.db.test.ts`, "lose every detail together with the run" |
| 12 | #155 | The same signature for the same failure only | `packages/core/src/failure.test.ts`, on the sample reports |
| 13 | #155 | Permissions are generated and tested | `npm run rbac:check`; `contracts/src/rbac.test.ts` |
| 14 | #155 | The seed has a session with a diagnosis | `seed.db.test.ts`, "gives the demo project a failed run …" |
| 15 | #156 | Each sample report gives the right counts, names and errors | `reports.test.ts` |
| 16 | #156 | No command in an untrusted folder or without a yes | `desk.test.ts`, "never starts …" |
| 17 | #156 | Stopping ends the whole process tree, on Windows too | `process.test.ts`, run on Linux and Windows |
| 18 | #156 | Console errors and failed requests, without headers and bodies | `trace.test.ts`, "passes on no header, cookie or body" |
| 19 | #156 | A broken or missing report is a clear message | `testRun.test.ts`, "without a usable report" |
| 20 | #156 | No tracked file is changed | `testRun.test.ts`, "no file that git tracks" |
| 21 | #157 | The order is right when clocks differ | `test_diagnosis.py`, "the timeline is in order although …" |
| 22 | #157 | Orders in a log change nothing | `test_diagnosis.py`, "orders in a log stay data" |
| 23 | #157 | The rules answer without AI, when it fails or is not allowed | `test_diagnosis.py`, "… the rules answer" |
| 24 | #157 | With the switch off no evidence reaches the AI | `test_diagnosis_db.py`, "evidence goes to the model only when …" |
| 25 | #157 | The measured result is in the docs | [ADR 0008](../../adr/0008-orchestrator.md) |
| 26 | #157 | A restart leaves no session open for ever | `test_diagnosis_db.py`, "a diagnosis that was cut off starts again" |
| 27 | #158 | An agent gets the cause with its evidence in two calls | `agent.test.ts` |
| 28 | #158 | An answer stays below the limit and names what is left out | `agent.test.ts`, "stays below the limit …" |
| 29 | #158 | "Not found" from outside; a viewer cannot start a session | `debug.db.test.ts`, "debug sessions" |
| 30 | #158 | Contracts, API reference and audit coverage | `npm run docs:api:check`; `auditCoverage.test.ts` |
| 31 | #158 | New diagnoses have their own limit | `debug.db.test.ts`, "have a limit of their own …" |
| 32 | #159 | An agent that cannot run tests is "not checked", with a reason | `test_gate_tests_db.py`, "an agent that cannot run tests …" |
| 33 | #159 | The loop ends at its limit | `test_workflow_compiler.py`, "a loop of fixes ends at its limit" |
| 34 | #159 | Workflows that exist keep working | `test_gate_policy.py` and `test_workflow_compiler.py`, the cases from before |
| 35 | #159 | TypeScript and Python accept the same specs | `v2/tests/workflow-cases.json`, used by both |
| 36 | #160 | The same failure is found, never from another project | `debug.db.test.ts`, "is found by its signature …" |
| 37 | #160 | It works without an embedding model | `debug.db.test.ts`, "needs no embedding model …" |
| 38 | #160 | Flaky only by the rule, with its numbers | `flaky.test.ts`; `debug.db.test.ts`, "flaky tests" |
| 39 | #160 | The same memory item is proposed once | `debug.db.test.ts`, "is proposed for the memory once …" |
| 40 | #161 | One click from a failed run to its cause, and from a citation to its evidence | `debug.test.ts`; `e2e/debug.spec.ts` |
| 41 | #161 | A running diagnosis updates by itself | `e2e/debug.spec.ts`, "without a reload"; `liveEvents.test.ts` |
| 42 | #161 | A clear text for no AI, deleted content and silent sources | `debug.test.ts`, "says …" |
| 43 | #161 | Colour is never the only sign | `debug.test.ts`, "how sure that is in words" |
| 44 | #161 | A browser test up to the rated diagnosis | `e2e/debug.spec.ts` |

## Test report

GitHub Actions on 2026-12-29, for `0c9d0d8`, with its own Postgres:

| Job | Result |
|---|---|
| JavaScript: lint, types, build, migrations, unit and database tests | pass: 2,194 unit tests, 1 skipped, and 541 database tests |
| Python: ruff, mypy, pytest | pass: 589 tests, none skipped |
| Browser | pass: 13 tests |
| Docs, dependency audit, secret scan, vendor names, GitGuardian | pass |

On Windows, against the hosted Postgres, with databases that were made for the tests:

- The first run of the database tests found four wrong expectations in the tests themselves, and no mistake in the product.
  The unit tests found two mistakes on Windows: a command that does not exist, and the exit code of a program that was
  stopped. All are fixed.
- `e2e/debug.spec.ts` passes, and the migrations and the seed run twice.
- One test hangs there while it cleans up, after all its checks passed: `chat.db.test.ts`, "stops when the person leaves".
  It is older than this feature and passes in CI.

**Not done:** the whole path with a real window of VS Code and a real coding agent.

## How to try it

In `v2/`, with `DATABASE_URL` set in `.env`:

```bash
npm ci
npm run db:migrate
npm run db:seed        # adds the template "Implement, test and fix" and an example failure
npm run test:db
npm run test:e2e -- e2e/debug.spec.ts --trace off
```

1. Start the services and open the project **Demo Project**, then **Insights** and **Debug**. The seed has one failure.
2. In a project of your own, open **Settings** and add a command under **Tests**.
3. Start a run in VS Code, let a test fail, and run **ADLC: Run Tests**. The failure appears on the Debug page.
