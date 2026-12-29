# Recording what a coding agent does in a run

## Overview

Until now a run knew what an agent said about its own work. With this change it also keeps what really happened: which
tools Claude Code used and how they ended, and, for every agent, which files changed. The developer sees in VS Code that
a run is recorded, and can pause it.

- Issue: [#172](https://github.com/Rajnish-J/ADLC/issues/172), part of spec
  [#170](https://github.com/Rajnish-J/ADLC/issues/170). It comes first because
  [#168](https://github.com/Rajnish-J/ADLC/issues/168) needs it.
- Branch: `feat/recorder-capture`, pull request [#199](https://github.com/Rajnish-J/ADLC/pull/199)
- Rules: [ADR 0011](../../adr/0011-evidence-of-a-run.md)

## What was built

- **Tools of Claude Code.** Its hooks give the name of each tool, the path, how long it took and how it ended. Commands
  come with their exit code. The command line and the output are sent only with extended capture.
- **Changed files of every agent.** Git compares the folder with the start of the run and of each step. This fills
  `run_changes`: files, lines, commits and, with extended capture, the patch.
- **A file as a buffer.** `.adlc/runs/<id>/outbox.jsonl` holds what was not sent yet, without secrets. It survives a lost
  connection and a restart, and keeps the order.
- **A line in the status bar,** "Recording DEMO-12". A click pauses the recording, and the run page shows the pause.
- **An endpoint for changes,** `POST /projects/:key/runs/:id/changes`, for the window that claimed the run.

## What each agent offers

Checked in the documentation of the vendors on 2026-12-29.

| Agent | Hooks | What ADLC records |
|---|---|---|
| Claude Code | [HTTP hooks](https://code.claude.com/docs/en/hooks) after each tool, with input, result and duration. A command that fails says its exit code in a text | Tools, commands and changed files |
| GitHub Copilot in VS Code | [In preview](https://code.visualstudio.com/docs/copilot/customization/hooks). They start a command, and are set up in files of the repository or of the person | Changed files, from git |
| Codex | [Hooks](https://developers.openai.com/codex/hooks) that start a command. The person has to review and trust them first. The page does not mention the IDE extension | Changed files, from git |
| Agents with step files | Not checked | Changed files, from git |

For Copilot and Codex, ADLC would have to install a program that their hooks start. That is a possible follow-up. Until
then the run shows no tool calls for them, and does not make any up.

## Files changed

| Area | Files (below `v2/` unless noted) |
|---|---|
| Contracts | `packages/contracts/src/evidence.ts`, `runEvents.ts`, `runs.ts` |
| Database | `apps/api/src/db/schema.ts`, `migrations/0022_run_capture.sql`, `services/orchestrator/app/db/tables.py` |
| API | `apps/api/src/runs/evidence.ts`, `routes.ts`, `present.ts`, `service.ts`, `orchestrator/client.ts` |
| Orchestrator | `services/orchestrator/app/runs/evidence.py`, `sweeper.py`, `app/harness/routes.py`, `app/diagnosis/store.py` |
| Extension | `apps/extension/src/runs/recorder.ts`, `changes.ts` and `sending.ts` (new), `git.ts`, `activeRun.ts`, `session.ts`, `manager.ts`, `mcp/hooks.ts`, `statusBar.ts`, `debug/desk.ts` |
| Web app | `workflow/runs/[runId]/run.ts`, `RunView.tsx` |
| Docs | ADR 0011, `THREAT_MODEL.md`, `api/contracts.md`, the README of the extension |

## Architecture and decisions

```mermaid
flowchart LR
  H[Hooks of Claude Code] -- "answered at once" --> Q[Recorder]
  G[Git: start of the run,<br/>start and end of each step] --> Q
  Q -- "without secrets" --> F[(outbox.jsonl)]
  F -- "in batches, in order" --> API[API: checks and<br/>removes secrets again]
  API --> O[Orchestrator] --> DB[(run_events,<br/>run_changes)]
```

- **A hook waits for nothing.** It puts the event in a list and answers. Removing secrets, writing and sending come later.
- **Git works in a folder of its own,** with its own index and objects, below `.adlc/runs/<id>/git`. Nothing in the
  repository changes. That folder holds the content of changed files until the run is over. It never leaves the computer.
- **The changes are those of the folder, not of the agent.** What the person edits during the run is in them too. The run
  page says so.
- **A patch is sent only with extended capture,** never holds a file that usually holds secrets, and has the same end
  date and the same readers as other long content.
- **After a pause the patch is left out for the rest of the run,** because it would show what changed during the pause.
  The names of the files are still sent.
- **A failed command of the agent is not taken for the failed test command.** Otherwise a search that found nothing would
  end up in the diagnosis of a test.

## How to run and use it

Run `npm run db:migrate` in `v2/` once, for migration `0022`. Start a run in VS Code and look at the status bar. The page
of the run in the web app shows the events and, under **Changes**, the files. Commands, output and the patch need
**Recording of runs** in the project settings.

## Traceability

| # | Criterion | Test / proof | Status |
|---|---|---|---|
| 1 | The run page shows the changed files of a run of every supported agent | `recording.test.ts`, one test with MCP tools and one with step files; `run.test.ts`; `changes.test.ts` | Done with fakes, not tried with real agents |
| 2 | Files that look like secrets appear with their name and `excluded`, never with content | `recording.test.ts`, "has the changed files of an agent …"; `apps/api/src/runs/evidence.test.ts`, "takes secrets out of what a run changed" | Done |
| 3 | A Claude session that is not part of the run is not recorded | `hooks.test.ts`, "records each tool of that session …"; `recording.test.ts` | Done |
| 4 | Losing the connection loses no events and keeps their order | `recorder.test.ts`, "a platform that is away"; `recording.test.ts`, "goes on after the connection was lost …" | Done |
| 5 | A pause is shown in the recording as a pause | `recorder.test.ts`, "a pause"; `recording.test.ts`; `run.test.ts` | Done |
| 6 | A hook adds less than 50 ms to a tool call | `recording.test.ts`, "holds up a tool for less than 50 ms": 36 of 40 calls with 33 KB of output | Done |

## Test report

The pull request has the results of the checks.

**Not done:** a run with a real coding agent in a real VS Code window.

## Known limitations and follow-ups

- **No tool calls of Copilot and Codex,** see above.
- **A folder without git** has no changed files in the recording.
- **A very large repository:** the agent gets its step after 10 seconds, also when git is not done. A file that changes in
  that time can then count as there before.
- **Long command output** may already be cut by Claude Code before ADLC gets it.
- **A lost connection of more than an hour after the end of a run** loses the rest: the platform takes nothing later.
- **Above 20 MB of waiting events,** only facts are kept, without output.
