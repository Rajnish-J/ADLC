# Agentic testing and debugging

## Overview

When a test fails in a run, ADLC now finds the likely cause by itself. It collects what happened around the failure, puts
it in order, and shows the causes with the evidence for each. The person sees this on the **Debug** page. The coding agent
gets the same answer through its tools. A quality gate can ask for passing tests, and sends the agent back with the
diagnosis when they fail.

- Spec: [#153 Debug](https://github.com/Rajnish-J/ADLC/issues/153), part of the plan
  [#147](https://github.com/Rajnish-J/ADLC/issues/147)
- Branch: `feat/agentic-testing-debugging`, on top of `feat/evidence-store`
  ([#197](https://github.com/Rajnish-J/ADLC/pull/197)). It has no pull request yet, so CI has not run for it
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

## How it was tested

Unit tests, type checks and linting pass for every commit. The pages were also opened in Chromium with made-up data, at
the size of a computer and of a phone.

**Not run yet, because no database was reachable:**

- every database test of this branch, and the migrations `0018` to `0021`;
- the browser test `e2e/debug.spec.ts`, from a failed test to its solved diagnosis;
- the whole path with a real window of VS Code and a real coding agent, and anything on Windows.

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
