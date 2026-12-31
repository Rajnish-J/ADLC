# Governed runs, MCP server and platform views

## Overview

The VS Code extension now does the agent steps of a workflow run. It asks the person, claims the run, opens the coding
agent (the *harness*) of each step, and hands its plan and result to the platform. Before this, the orchestrator could
hand out steps, but nothing took them outside tests. The extension also shows the platform's stories and puts its
assistants in the chat of VS Code.

- Sub-issue: [#44 Governed runs, MCP server and platform views](https://github.com/Rajnish-J/ADLC/issues/44)
- Parent spec: [#72 VS Code extension](https://github.com/Rajnish-J/ADLC/issues/72). #44 is its last sub-issue.
- Branch: [`feat/extension-governed-runs-mcp`](https://github.com/Rajnish-J/ADLC/tree/4ffd5339b2c8cdf8b9fdd5027c84a5ce181be098),
  pull request [#129](https://github.com/Rajnish-J/ADLC/pull/129)
- Builds on [the harness protocol](../harness-assignment-protocol/README.md),
  [the sign-in](../extension-pat-sign-in/README.md) and
  [the discovery of agents and skills](../extension-discovery-catalog-sync/README.md) of the extension.

## What was built

### #44 Governed runs, MCP server and platform views (`0917e76`)

**Request and claim.** A run starts from the Stories view, from **ADLC: Start Run**, from `@adlc /run DEMO-12`, or on
the web. VS Code asks before it takes a run that was started elsewhere. A window works on one run at a time.

**Links both ways.** The page of a waiting run has **Open in VS Code**, only for the person who started it. VS Code
opens the page of a run with **ADLC: Open Run in Browser**, and with **Review in browser** when a plan waits for
approval.

**MCP server.** It gives a harness five tools:

| Tool | What it does |
|---|---|
| `adlc_next_step` | Gives the step, or says to wait, to stop because another harness takes over, or that the run is over |
| `adlc_submit_plan` | Hands in the plan of a step |
| `adlc_complete_step` | Hands in the result, or says that the step cannot be done |
| `adlc_search_memory` | Searches the memory of the project |
| `adlc_add_memory` | Adds to the memory of the project or the story |

**Coding agents.** What each one supports:

| Coding agent | Gets its steps by | Tool calls and skills seen | Changed files |
|---|---|---|---|
| Claude Code | MCP tools | yes, by hooks | seen by hooks |
| GitHub Copilot, Codex | MCP tools | no | what the agent declares |
| Cline, Roo Code, Kilo Code, Continue, Gemini Code Assist | step files | no | what the agent declares |

**Stories view.** The open stories assigned to the person, then the board of each project, with live updates.

**Chat.** `@adlc` talks to the platform's assistants. A change they want to make is shown first and needs a yes.
`/stories` lists the person's open stories, and `/run` starts a run.

## Files changed

54 files, +6,002 / −63. Paths are under `v2/`, and those of the extension under `v2/apps/extension/`.

| Area | Files |
|---|---|
| Runs (new) | `src/runs/`: `manager.ts` finds, asks and claims; `session.ts` runs the protocol; `activeRun.ts` holds what exists only during a run; `wiring.ts` changes settings files; `checkpoints.ts` handles step files; `openHarness.ts`, `window.ts`, `material.ts` and helpers |
| MCP server (new) | `src/mcp/`: `server.ts`, `tools.ts`, `hooks.ts` |
| Live events (new) | `src/platform/eventStream.ts`, `liveEvents.ts` |
| Views and chat (new) | `src/views/stories.ts`, `src/chat/participant.ts`, `src/links.ts`, `src/signIn.ts` |
| Extension, changed | `package.json`, `README.md`, `src/extension.ts`, `commands.ts`, `discovery/branch.ts`, `platform/client.ts` |
| Test helpers | `src/testing/` |
| Contracts | `packages/contracts/src/runs.ts`: `EXTENSION_ID` and `runLinkFor()`; `docs/api/contracts.md` is generated |
| Web | `RunView.tsx`: the "Open in VS Code" link |

No change to the API, the database or the orchestrator, and no new environment variable. The extension has two new
dependencies, `@modelcontextprotocol/server` 2.6.0 and `zod`, both bundled into it.

## Architecture and decisions

```mermaid
sequenceDiagram
  participant P as Person
  participant E as Extension
  participant H as Harness
  participant A as Platform
  E->>A: this window is open, with these harnesses (every 15 s)
  A-->>E: event: a run waits
  E->>P: Start DEMO-12 in Claude Code?
  P->>E: Start
  E->>A: claim
  E->>E: open the MCP server, add the settings
  E->>H: open with the first message
  H->>E: adlc_next_step
  E->>A: next
  A-->>H: the step, in its plan phase
  H->>E: adlc_submit_plan
  E->>A: submit
  P->>A: approve on the web, if the workflow asks for it
  H->>E: adlc_next_step, then adlc_complete_step
  E->>A: submit
  H->>E: adlc_next_step
  E-->>H: another harness takes over, end your turn
  E->>E: open the other harness
```

**The orchestrator decides, the extension asks.** The orchestrator gives a step again until its result is in, so
nothing is lost when VS Code restarts. After a restart, the extension asks before it opens a harness again.

**Handoff.** `adlc_next_step` tells the harness that its turn is over, and the extension opens the next one. A harness
that asks again gets the same answer, and the next one is not opened twice.

**Who can reach the MCP server.** It listens on `127.0.0.1`, on a random port, and only during a run. Each harness of a
run gets its own secret, which stops working with the run. A request with an `Origin` header or another `Host` is
refused, so a web page cannot use it. The secret is never in the first message or in a notice.

**Settings files.** Claude Code gets entries in `.mcp.json` and `.claude/settings.local.json`, Codex in
`.codex/config.toml`. Copilot needs none, because VS Code gives it the server. The entries are taken out after the run,
when the window closes, or at the next start after a crash. A file that git tracks, or that cannot be read safely, is
not touched. The harness then uses step files.

**Step files.** The extension writes the step to `.adlc/runs/<run>/`, and the harness writes `plan.md` or `done.md`
there. Git ignores the folder.

**Privacy of hooks.** Claude Code's hooks count tool calls and name changed files and skills. What a tool was given is
not kept.

**Trust.** Runs need a trusted folder. The manifest now says `limited` for untrusted folders instead of `true`. The
sign-in, stories and chat still work there.

Decisions made by the author:

| Question | Decision |
|---|---|
| Handoff link | Both ways: web to VS Code, and VS Code to web |
| MCP server | The official SDK. It serves clients of the old and the 2026-07-28 protocol |
| Settings of the harnesses | Temporary entries in files of the folder. A tracked file is never touched |
| Chat | The platform's assistants, plus `/stories` and `/run` |
| Claiming | Always ask first, except for a run started in VS Code |
| Coding agents | Three with MCP, five with step files |

Background: [ADR 0008, the orchestrator](../../adr/0008-orchestrator.md).

## How to run and use it

Commands run in `v2/`, with the [environment](../../INSTALL.md) set up.

1. `npm run dev:api`, `npm run dev:orchestrator` and `npm run dev:web`.
2. `npm run package:extension`, then `code --install-extension apps/extension/adlc-extension-0.1.0.vsix`.
3. Open a folder you trust, with a coding agent installed in VS Code, and run **ADLC: Sign In**.
4. In the Stories view, select the play button of a story, and pick a workflow and a coding agent.
5. Send or paste the first message, if VS Code says so.
6. When the plan waits for approval, select **Review in browser** and approve it there.

A run started on the web waits two minutes for VS Code. The link has the form
`vscode://adlc.adlc-extension/run?project=DEMO&run=<id>`.

The [README of the extension](../../../v2/apps/extension/README.md) is the guide for its users.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #44 | Request and claim a run; open the browser handoff link | `runs/manager.ts`, `startRun.ts`, `ui.ts`; `runLinkFor()`; `RunView.tsx` | `requests.test.ts` "a run from the web", "a link", "Start Run" and "opens the run in the browser"; `run.test.ts` (web) "offers to open a waiting run in VS Code" | Done |
| 2 | #44 | Loopback MCP server exposes next-step, submit-plan, complete-step and memory tools | `mcp/server.ts`, `mcp/tools.ts` | `server.test.ts` "lists the five tools" and "passes on what a harness hands in", for both protocols | Done |
| 3 | #44 | Per-harness config for MCP/hooks; basic file checkpoints for others | `runs/wiring.ts`, `mcp/hooks.ts`, `runs/checkpoints.ts` | `wiring.test.ts`, `hooks.test.ts`, `checkpoints.test.ts` | Done |
| 4 | #44 | Platform stories view and chat participant | `views/stories.ts`, `chat/participant.ts` | `stories.test.ts`, `participant.test.ts`; both registered in VS Code 1.151 | Done |
| 5 | #44 | Tests cover the protocol and handoff | | `session.test.ts` "goes from plan to approval to work, to another harness and back, to the end"; `requests.test.ts` "runs through both harnesses…" | Done |
| 6 | #72 | A governed run hands steps to the right harness | `runs/session.ts`, `activeRun.ts`; orchestrator `app/harness/` (#30) | As 5, against a fake orchestrator; `test_harness_db.py` for the real one | Done |
| 7 | #72 | MCP server binds loopback only | `mcp/server.ts` | `server.test.ts` "listens on the loopback address only", which also tries the other addresses of the computer | Done |

The other two criteria of #72 were met by #42 and #43.

## Test report

Run on 2026-12-27 in `v2/` on Windows, against the hosted development Postgres.

| Command | Result |
|---|---|
| `npm run lint` | pass (19 s) |
| `npm run typecheck` | pass (26 s) |
| `npm test` | pass: 1,623 tests in 109 files (17 s) |
| `npm run build` | pass (19 s) |
| `npm run package:extension` | pass (7 s) |
| `npm run db:migrate` and `db:seed`, each twice | pass |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run test:db`, in three shards | pass: 494 tests (505 s) |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `ruff check`, `ruff format --check`, `mypy` (orchestrator) | pass |
| `pytest` (orchestrator), in CI | pass: 447 tests |
| `npm run test:e2e`, in CI | pass: 8 tests, without a retry |

Windows Smart App Control blocks the database driver of the orchestrator (`psycopg`) on the development machine, so the
orchestrator cannot start there. That is why the last two ran in CI only, on
[#129](https://github.com/Rajnish-J/ADLC/pull/129). The other CI jobs passed too.

New tests, in `apps/extension/src/` unless named otherwise:

- `runs/session.test.ts`: the protocol, handoff, lost answers, a harness that does not connect, and a cancelled run.
- `runs/requests.test.ts`: asking, claiming, links, starting, restarts and sign-out, through the real MCP server.
- `runs/wiring.test.ts`: settings are added and taken out to the letter, also after a crash and in a git repository.
- `runs/checkpoints.test.ts`: steps and results through files.
- `runs/material.test.ts`: the instructions of agents and skills on disk.
- `mcp/server.test.ts`: who can reach the server, and the five tools with an old and a new client.
- `mcp/hooks.test.ts`: what is counted, and what is ignored.
- `platform/liveEvents.test.ts`: connecting, reconnecting and reading the event stream.
- `views/stories.test.ts`: the view, and following changes.
- `chat/participant.test.ts`: questions, approvals and both commands.
- `extension.test.ts` (extended): the view, chat and server of the manifest are registered.
- `runs.test.ts` in the contracts and `run.test.ts` in the web app (extended): the link to VS Code.

Checked by hand during the implementation:

- In a separate VS Code 1.151 window, the packaged extension loaded with all commands and views.
- With the real API, web app and hosted database, but without the orchestrator: sign-in, live updates, stories, agent
  instructions, memory and chat.
- **Not checked:** a run in the real panel of a coding agent, and a whole run of the extension against the real
  orchestrator.

To rerun: `npm test -- apps/extension`, and `npm run test:e2e -- runs`.

## Known limitations and follow-ups

- Nobody has done a run in the real Claude Code panel yet. If it does not read `.mcp.json`, VS Code offers step files.
- The commands that show Cline, Roo Code, Kilo Code, Continue and Gemini are untested. The first message is copied, so
  it can be pasted by hand.
- Developers cannot add project memory on a run without a story, because that needs `memory.curate`.
- The platform records every run as started on the web, also from VS Code.
- The model and the tokens of a harness are not reported.
- Neither VS Code nor the run page has a button to cancel a run. The Runs assistant in the web chat can do it, as can
  `POST /api/v1/projects/:key/runs/:id/cancel`. VS Code then stops the run.
