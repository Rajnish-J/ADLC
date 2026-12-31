# Recordings: play back a run, compare two, try again

## Overview

A run knew only its steps and its last error. Now everything that was recorded can be played back step by step, two runs
can be put next to each other, and a new run can start from any step with the files of that time. Rules also find mistakes
that agents make again and again.

- Spec: [#170](https://github.com/Rajnish-J/ADLC/issues/170), with
  [#171](https://github.com/Rajnish-J/ADLC/issues/171), [#173](https://github.com/Rajnish-J/ADLC/issues/173),
  [#175](https://github.com/Rajnish-J/ADLC/issues/175), [#176](https://github.com/Rajnish-J/ADLC/issues/176) and
  [#177](https://github.com/Rajnish-J/ADLC/issues/177)
- Branch: `feat/recorder-capture`
- What is recorded: [Recording what a coding agent does](../recorder-capture/README.md)
- Rules: [ADR 0011, evidence](../../adr/0011-evidence-of-a-run.md) and [ADR 0012, replay](../../adr/0012-replay-of-a-run.md)

The pictures show made-up runs.

## The page

**Insights → Recordings** is in every project, old and new. It needs no setup and no AI provider.

### Play back

![A failed run, opened at the failure](failed-run.png)

- **A failed run opens at the failure.** From the page of the run it is one click to the recording, and one on **Back** to
  the event before.
- **Steps, and rounds inside a long step.** A round is some edits and the tests after them. So the round where tests began
  to fail can be seen at once.
- **Reads, searches and passed tests are one counted line.** Everything else, and every failure, is always shown.
- **Each moment and each step has a link.** The details show what is known: the tool, the file, how long it took, the
  output, and what the run changed in the file.
- **Keys:** the arrows move and fold, `F` goes to the next failure, `Home` and `End` to the first and last line, `Esc`
  closes the details.

![One change, with what the run changed in that file](moment.png)

On a phone the details come up from below.

<img src="phone.png" alt="The same moment on a phone" width="300">

### Compare

![Two runs of one story side by side](comparison.png)

On top is the first change, command, test or decision that was not the same. Reading does not count, and neither does
time. Runs of different workflows are compared by their results and files only, and the page says so.

### Try again

<img src="try-again.png" alt="The question before a new run" width="480">

The new run gets the files as they were when the step began, in a folder of its own. **Only restore the files** makes the
folder without a run. When the files of a step are not there, the page says why and offers a new run from the beginning.

### Mistakes that come back

![Mistakes in several runs](mistakes.png)

| Mistake | When it counts |
|---|---|
| Command failed again | The same command failed three times or more. Needs command lines, so extended recording |
| Changed back and forth | A file was changed three times or more, and something failed in between |
| Tests removed or skipped | Fewer tests, or more skipped ones, than before. **Shown for every run, also when it succeeded** |
| Plan not followed | Most files that changed are not in the plan. A plan that names no file says nothing |
| Gate failed again | The same gate did not pass twice for the same reason |

The list looks at the last 50 finished runs. It names agents and workflows, never people. From each mistake, a click leads
to a memory item that is already begun, or to the instructions of the agent.

**The run in short** says what was done, what went wrong and what is left, on the page of each recording. Rules write it,
and each sentence leads to its events. With an AI provider, and when the owner allows evidence to go there, a button has
the same facts written in better words. A sentence that names no fact is left out.

## Architecture and decisions

```mermaid
flowchart LR
  E[(run_events,<br/>run_changes)] --> A[API: recordings]
  A -- "events after a number" --> T[Timeline in the browser:<br/>steps, rounds, folds]
  A --> C[Comparison]
  A --> P[Rules: summary<br/>and mistakes]
  P -. "if allowed" .-> AI[AI provider]
  T -- "Try again from here" --> R[New run that waits<br/>for its folder]
  R --> V[VS Code: worktree with<br/>the files of the step]
```

- **A recording is not a second copy.** It is the evidence of the run, in order.
- **Pages of events start after a number,** not after a count. So nothing is skipped or shown twice while a run grows.
- **The browser draws only the rows in sight.** The API sends 2,000 events at a time.
- **What is missing says why.** Not reported by the agent, paused, deleted, past its end date, and facts only are five
  different texts.
- **The words follow ADR 0012:** play back, restore, try again. The page says that the agent may do something else.

## Files changed

| Area | Files (below `v2/`) |
|---|---|
| Contracts | `packages/contracts/src/recordings.ts`, `runs.ts`, `runEvents.ts` |
| Database | `apps/api/migrations/0024_run_retry.sql` |
| API | `apps/api/src/recordings/`, `apps/api/src/runs/service.ts` and `routes.ts` |
| Orchestrator | `services/orchestrator/app/runs/`, `app/workflows/state.py` |
| Extension | `apps/extension/src/runs/restore.ts`, `git.ts`, `manager.ts`, `mcp/tools.ts` |
| Web app | `apps/web/src/app/(app)/projects/[key]/recordings/`, links on the pages of runs, stories and debug sessions |
| Tests | `e2e/recordings.spec.ts`, and next to each file |

## How to run and use it

Run `npm run db:migrate` in `v2/` once, for migration `0024`. Then work on a story in VS Code and open
**Insights → Recordings**. The [user guide](../../USAGE.md#look-back-at-a-run) has the rest.

## How fast it is

Measured on 2026-12-30 in the cloud container with a made-up run of 10,000 events, a production build and an API without a
database:

| Part | Time |
|---|---|
| First events on the page | 0.4 s |
| All 10,000 events, opened at the failure | 0.6 s |
| Work of the page for one frame while scrolling | 4.5 ms |

Drawing took about 40 ms a frame, with 10,000 events and with 300, because the container has no graphics card. Reading from
Postgres comes on top: 0.1 to 0.2 s for all 10,000 events, measured with a local one.

## What was tested, and what was not

| What | How |
|---|---|
| Rules for the timeline, the comparison, the summary and mistakes | Unit tests. Each kind of mistake has a recording that shows it and one that does not |
| The pages | Unit tests of the HTML, and by hand in a browser on 2026-12-30: wide, 360 px, dark, with the keyboard, with a run that grows |
| Saving, restoring, trying again in the extension | Unit tests with real git repositories, on Linux and, in CI, on Windows |
| Endpoints, permissions, migrations | Database tests, here on 2026-12-30 and in CI |
| Open, try again and compare, from end to end | `e2e/recordings.spec.ts`, here on 2026-12-30 and in CI |
| A real coding agent, a real VS Code window | **Not tried yet** |
| Someone who has not seen the run finds the bad edit within a minute | **Needs a person.** Not tried yet |

## Known limitations

- **What changed in a file is that of the whole run,** not of each edit.
- **Restoring works only on the computer where the run worked,** for 30 days, and needs git with a commit. The folders of
  submodules are empty after it.
- **`git push --mirror` would also send the saved files.** A normal push does not.
- **Copilot, Codex and agents with step files** do not report tools and commands, so their recordings are shorter.
