# Workflow canvas, runs and approvals

## Overview

Workflows and runs existed in the API and the orchestrator, but the web app only had a flat list of workflows, and a run
had no page. Now people see a workflow as a canvas, build and change workflows on it, follow a run live, and approve or
reject the step it waits for.

- Spec: [#70](https://github.com/Rajnish-J/ADLC/issues/70), Web application
- Sub-issue: [#38](https://github.com/Rajnish-J/ADLC/issues/38)
- Branch: [`feat/workflow-canvas-runs-approvals`](https://github.com/Rajnish-J/ADLC/tree/feat/workflow-canvas-runs-approvals)

## What was built

Commit [`6b5b938`](https://github.com/Rajnish-J/ADLC/commit/6b5b938), plus a merge of `develop` and the commits that add
these docs. The API, contracts, database and orchestrator are unchanged: [runs](../runs-approvals-sse/README.md) and
[workflows](../catalog-ownership/README.md) already had the endpoints.

| Page, under `/projects/:key` | What |
| --- | --- |
| `/workflow` | The workflows, now linked, and the runs of the project with a status filter and "Load more" |
| `/workflow/:id` | Read-only canvas, with Edit, Make a copy and Make default |
| `/workflow/new`, `/workflow/:id/edit` | The editor |
| `/workflow/runs/:runId` | A run: approval, canvas with live status, steps, evaluations, changes, timeline, events |

Runs on the dashboard link to their own page instead of their project.

## How it fits together

```mermaid
flowchart LR
  W["/workflow/:id"] --> C[WorkflowCanvas]
  R["/workflow/runs/:runId"] --> C
  C --> F["flow.ts: places, edges, status"]
  E["/workflow/:id/edit"] --> K[EditorCanvas] --> F
  E --> I[Inspector]
  E --> H["history.ts: selection, undo"]
  E --> X["editor.ts: the rules"]
  E -->|POST or PATCH workflow| API
  R --> A[ApprovalCard] -->|POST approval| API
  API -->|SSE /events| L[liveEvents] -->|router.refresh| R
```

- **The workflow spec is the state of the editor.** `editor.ts` has the rules without React, and every edit gives a new
  spec. Undo keeps the earlier ones. Typing in one field is undone at once.
- **Hints and errors differ.** `problemsOf` repeats the main rules of the orchestrator's `validate.py` and lists what
  would stop a run. It never blocks saving, as the API accepts unfinished workflows. `fieldErrorsOf` uses the schema of
  the contracts, and does block saving. The orchestrator has the last word, and it also reads conditions and values.
- **An approval names the step on the screen.** The API refuses it when the run waits for something else by then.
- **A rejected step ends the run as failed**, unless the workflow has a condition that handles it.
- **Live refresh** has a new scope: one run with its steps, or all runs of a project. Other pages refresh as before.
- **Sizes and handles of nodes are given to React Flow** (`draw.ts`). Without them, edges vanish for a moment after
  every change. Edges stay below the nodes, or those of a selected step would cover the handles.

## Decisions

| Decision | Why |
| --- | --- |
| A clickable prototype first | The canvas is the riskiest screen of the spec. Approved by the author |
| New workflow, Make a copy and Make default | Templates of the platform cannot be changed, only copied. Chosen by the author |
| Starting and cancelling runs is left out | Not part of #38. Chosen by the author |
| The browser test uses the real orchestrator, also in CI | It proves the approval end to end. Chosen by the author |
| `@xyflow/react` and `@dagrejs/dagre` | The libraries of v1. dagre places the nodes that have no position |
| All eight kinds of node, not only those of the issue | A workflow needs a trigger and an end, and existing ones use the others |
| No live refresh in the editor | It would replace what someone is working on. A save names the version it is based on instead |

Changes to earlier behaviour, both approved: dashboard runs link to the run, and `WorkflowRows` needs a project key for
its links. `dashboard.test.ts` and `project.test.ts` follow.

## Files changed

| Path | Content |
| --- | --- |
| `v2/apps/web/src/components/workflow/` | The canvas, its layout and nodes, and the rules of the editor |
| `v2/apps/web/src/app/(app)/projects/[key]/workflow/` | The pages, the editor, and the run with its approval |
| `v2/apps/web/src/components/RunChips.tsx` | Status of a run and of a step |
| `v2/apps/web/src/lib/`, `v2/apps/web/src/hooks/` | The run scope of live events, and `duration` |
| `v2/e2e/runs.spec.ts`, `v2/playwright.config.ts` | Browser test, which also starts the orchestrator |
| `.github/workflows/ci.yml` | `uv` in the `Browser` job |
| `v2/apps/web/package.json`, `v2/package-lock.json` | Two new libraries |
| `docs/USAGE.md` | Browser tests need `uv` |

## Run it

Set up `v2/.env` and the database with the [install guide](../../INSTALL.md), then from `v2/`:

```sh
npm run dev:api
npm run dev:web
npm run dev:orchestrator
```

Open `http://localhost:3000/projects/DEMO/workflow`. Org admins, owners and leads can edit workflows and approve steps.
Others see the same pages without those controls. There are no new environment variables and no migration.

In the editor:

- **Add:** select a step, then choose a kind. The new step goes after it and takes over its connection.
- **Connect:** drag from the dot of a step to another step, or press the dot and then the step. Without a mouse, use
  "Leads to" in the settings.
- **Keys:** Tab and Enter select a step, the arrow keys move it, Delete removes it, and Ctrl+Z undoes.

A run starts through the API or the VS Code extension: `POST /api/v1/projects/:key/runs`, then a window claims it.

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #38 | Read-only canvas renders nodes and edges from a spec | `WorkflowCanvas.tsx`, `flow.ts`, `NodeCard.tsx` | `flow.test.ts`, with the spec fixtures shared with the orchestrator | Done |
| 2 | #38 | Edit mode adds, connects and configures nodes (agent, harness, skills, condition, gate) | `workflow/editor/`, `components/workflow/editor.ts` | `components/workflow/editor.test.ts`, `workflow/editor/editor.test.ts`; `runs.spec.ts` adds, configures and connects | Done |
| 3 | #38 | Run detail shows steps, timeline, events and evaluations | `runs/[runId]/RunView.tsx`, `run.ts` | `run.test.ts`; `runs.spec.ts` opens a run | Done |
| 4 | #38 | Approve and reject work from the web | `ApprovalCard.tsx` | `run.test.ts` per role; `runs.spec.ts` approves one run and rejects another | Done |
| 5 | #38 | A prototype is approved before edit mode is built | A clickable prototype on sample data | Approved by the author on 2026-12-26, before any editor code | Done |
| 6 | #38 | E2E covers opening a run and approving a step | `v2/e2e/runs.spec.ts` | Passed locally against the real orchestrator; runs in the `Browser` CI job | Done |
| 7 | #70 | Sign in with Google and GitHub from the browser | `server/auth/` | Stubbed providers only, never real credentials | Open |
| 8 | #70 | Core journey: project, story, run, approve | The web parts now exist | A run cannot be started from the web, and no test takes one story through all of it | Open |
| 9 | #70 | Controls are permission-gated | Workflow and approval controls added here | `run.test.ts`, `workflow/editor/editor.test.ts`; the other controls come with #36, #37 and #39 | Open |

## Test report

| Command (in `v2/` unless noted) | Result |
| --- | --- |
| `npm ci --dry-run` | pass, the lock file is in step |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass |
| `npm test` | 1212 passed, 78 files |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` in `services/orchestrator` | pass |
| `pytest` in `services/orchestrator`, without a database | 342 passed, 104 skipped. CI runs the skipped ones |
| `npm run test:e2e` | Not run again after merging `develop`. Before that, `runs.spec.ts` and `projects.spec.ts` passed on the final code; `stories.spec.ts` passed in some runs and failed in others, see the limitations |
| `npm run test:db`, migrate and seed | Not run again after merging `develop`, by decision of the author: CI runs them. 476 passed shortly before the last two editor fixes, which touch no database code |

New and changed tests:

| File | Proves |
| --- | --- |
| `components/workflow/flow.test.ts` | Every shared spec is drawn, nodes do not overlap, status of the latest step, the list for screen readers |
| `components/workflow/editor.test.ts` | Opening loses nothing, which connections are allowed, adding and removing, each hint, each error |
| `workflow/editor/editor.test.ts` | Undo, the settings of each kind, missing agents and skills, who sees which action |
| `workflow/runs.test.ts` | The list of runs, its filter, and a refresh that keeps older runs |
| `workflow/runs/[runId]/run.test.ts` | Every part of a run, the approval per role and what it sends, a sentence for each event |
| `liveEvents.test.ts` (added cases) | Which events concern a run or the list of runs |
| `dashboard.test.ts`, `project.test.ts` (changed, approved) | Links to the run and to the workflow |
| `e2e/runs.spec.ts` | Build a workflow, keep unsaved work, save it, approve one run and reject another |

Checked by hand in Chromium, not in a repository test: saving over someone else's version, connecting by press, moving
and deleting by keyboard, and the editor at 360, 768 and 1440px, on a phone with touch, and in dark mode.

## Known limitations and follow-ups

- **`stories.spec.ts` is flaky.** Its keyboard part presses Space once the card looks moved, which can be before the
  board has registered the new column. The card then drops where it was. The board and the test are unchanged here. Not
  tried on `develop` alone.
- Runs cannot be started or cancelled from the web.
- Workflows cannot be deleted. The API has no endpoint for it.
- The Back button of the browser leaves the editor without asking. Links and closing the tab do ask.
- Changes are a summary of files, not a full diff, and a run takes no feedback yet.
- The harness is a text field, because the set of harnesses is open.
