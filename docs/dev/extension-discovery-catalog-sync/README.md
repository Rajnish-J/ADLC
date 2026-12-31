# Agent and skill discovery plus catalog sync

## Overview

The VS Code extension now finds the agents and skills a folder defines, shows them with their problems, and sends them
to the catalog of a project on the platform. Before this, only a linked GitHub repository could fill that part of the
catalog.

- Sub-issue: [#43 Agent and skill discovery plus catalog sync](https://github.com/Rajnish-J/ADLC/issues/43)
- Parent spec: [#72 VS Code extension](https://github.com/Rajnish-J/ADLC/issues/72). This work covers **only #43**.
- Branch: [`feat/extension-discovery-catalog-sync`](https://github.com/Rajnish-J/ADLC/tree/f9c2c9b1ec0504965e63be8fe379e3b1f2313e15)
- Builds on [the sign-in of the extension](../extension-pat-sign-in/README.md) and
  [the catalog import from GitHub](../repo-editing-commit-import/README.md).

## What was built

### #43 Agent and skill discovery plus catalog sync (`301c320`)

**Discovery.** The extension reads these files with the parser the GitHub import uses, `@adlc/core/discovery`:

| Files | Become |
|---|---|
| `.claude/agents/**/*.md` | agents |
| `.claude/skills/**/SKILL.md` | skills |
| `AGENTS.md`, anywhere | agents |
| `agent.yaml` or `agent.yml`, anywhere | agents |
| `.github/agents/**/*.agent.md` | agents |
| `.cursor/rules/**/*.mdc` | agents |

Files are read and parsed, never run. `node_modules`, `.git`, `.venv`, `dist` and `.claude/worktrees` are left out.

**Duplicates.** Two agents, or two skills, with the same name count as one. The first source in the table wins.

**View.** "Agents and Skills", in the ADLC container of the activity bar. It lists sources, then definitions, then
details, and a click opens the file. It follows file changes, half a second after the last one.

**Problems panel.**

| Severity | When | Synced? |
|---|---|---|
| Error | Broken YAML, not UTF-8 text, over 1 MiB, or cannot be opened | No |
| Warning | Something is missing, such as the description | Yes. A new agent starts switched off |
| Information | Another file with other text defines the same name, and wins | No |

**Commands**

| Command | Id |
|---|---|
| ADLC: Sync Agents and Skills | `adlc.syncCatalog` |
| ADLC: Refresh Agents and Skills | `adlc.refreshDefinitions` |

**API.** `POST /api/v1/projects/:key/catalog/sync` takes a branch and the files, and answers what changed.

## Files changed

| Area | Files (under `v2/`) |
|---|---|
| Extension | `apps/extension/src/discovery/` (new), `platform/client.ts`, `platform/connection.ts`, `commands.ts`, `extension.ts`, `package.json`, `media/adlc.svg`, `README.md` |
| API | `apps/api/src/catalog/sync.ts` and `importDefinitions.ts` (new), `catalog/routes.ts`, `orchestrator/client.ts`, `repos/catalogImport.ts` |
| Shared | `packages/contracts/src/catalogSync.ts` (new), `packages/core/src/discovery/index.ts` and `model.ts` |
| Web | `activity/activity.ts`: the sentence for the new audit entry |
| Docs | `docs/api/contracts.md` (generated) |

## Architecture and decisions

```mermaid
sequenceDiagram
  participant P as Person
  participant E as Extension
  participant A as API
  participant O as Orchestrator
  P->>E: Sync Agents and Skills
  E->>E: read the files again
  E->>A: GET /me, GET /projects
  E->>P: which project? confirm
  E->>A: POST /projects/KEY/catalog/sync (branch, files)
  A->>A: permission, no linked repository, parse
  A->>O: POST /catalog/import
  O-->>A: added, updated, removed
  A->>A: audit entry
  A-->>E: the counts
```

Decisions made by the author:

| Question | Decision | Rejected |
|---|---|---|
| A project with a linked GitHub repository | Refuse with 409. Its default branch decides, so unmerged local edits never reach other people's runs | Replace until the next GitHub sync. Keep both side by side |
| Who may sync? | `agent.configure`: lead, owner, org admin | `code.edit`, which includes developers |
| When? | Only on command, after a confirmation | Automatically after the first time |

Made during implementation:

- **The extension sends files, and the API parses them.** There is one parser and one mapping to catalog entries. The
  mapping moved from `repos/catalogImport.ts` to `catalog/importDefinitions.ts`, and both imports use it.
- **A sync replaces.** Repository entries that are not among the files are removed, unless a workflow uses them. The
  confirmation says so, and names the files that cannot be read.
- **The orchestrator checks no permission here**, unlike in its other catalog routes: `/catalog/import` gets no user,
  because GitHub starts it too. The API checks before it calls.
- **The chosen project is remembered per folder, not in a setting.** A repository can carry settings, and could then
  choose the project. The person confirms the project each time.
- **One client serves a whole sync**, so signing in to another platform meanwhile cannot redirect the files.
- **The branch** comes from VS Code's Git extension. Without one it is `workspace`.
- **Paths are compared relative to the folder.** On Windows, VS Code writes the drive as `/C:` for folders and `/c:`
  for changed files.

No database migration, no new dependency, no new environment variable, and no change to the orchestrator.

## How to run and use it

Commands run in `v2/`, with the [environment](../../INSTALL.md) set up.

1. `npm run dev:api`, `npm run dev:orchestrator` and `npm run dev:web`.
2. `npm run package:extension`, then `code --install-extension apps/extension/adlc-extension-0.1.0.vsix`.
3. Run **ADLC: Sign In**, as [described for the sign-in](../extension-pat-sign-in/README.md#how-to-run-and-use-it).
4. Open a folder with definitions and the ADLC view, then run **ADLC: Sync Agents and Skills**.
5. The agents and skills are in the web app, on the project's Agents page.

Without the extension:

```bash
curl -X POST -H "Authorization: Bearer $PAT" -H 'content-type: application/json' \
  -d '{"branch":"main","files":[{"path":"AGENTS.md","content":"# House rules\n\nBe kind."}]}' \
  http://127.0.0.1:4000/api/v1/projects/DEMO/catalog/sync
```

It takes at most 1,000 files of up to 1 MiB each, and 8 MiB in all. An empty list removes the entries.

| Status and code | When |
|---|---|
| 400 `invalid_request` | The body breaks [the contract](../../api/contracts.md) |
| 403 `forbidden` | The role may not configure agents |
| 404 `not_found` | The project is not visible to the caller |
| 409 `repository_linked` | The project has a linked repository |
| 502 `bad_gateway`, 503 `orchestrator_unavailable` | The orchestrator gave no usable answer, or cannot be reached |

A sync that changed something writes the audit entry `project.catalog_synced`, with the branch and the counts.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #43 | Discover `.claude/agents`, `.claude/skills/*/SKILL.md`, `.github/agents`, `AGENTS.md`, `agent.yaml` and Cursor rules | `discovery/workspace.ts`, `core/src/discovery/adapters.ts` | `workspace.test.ts` "finds the definitions of every convention, and nothing else"; a run in VS Code 1.151 | Done |
| 2 | #43 | Tree view groups by source; invalid files show a diagnostic | `discovery/tree.ts`, `discovery/diagnostics.ts` | `discovery.test.ts` "groups by source…" and "the Problems panel"; diagnostics seen in VS Code 1.151 | Done |
| 3 | #43 | Sync pushes the catalog to the platform | `discovery/sync.ts`, `catalog/sync.ts` | `sync.test.ts`, `sync.db.test.ts`; a sync through the real API and orchestrator | Done |
| 4 | #43 | Deduplicate identical definitions | `inspect()` in `core/src/discovery/index.ts` | `discovery.test.ts` (core) "names the files that define the same thing again"; `sync.test.ts` "sends a definition once" | Done |
| 5 | #43 | Tests cover each adapter and a malformed file | | `discovery.test.ts` (core), `workspace.test.ts` "says why a file cannot be used" | Done |
| 6 | #72 | Discovery reads the documented project files | As 1 | As 1 | Done |
| 7 | #72 | A governed run hands steps to the right harness | | Waits for #44 | Open |
| 8 | #72 | MCP server binds loopback only | | Waits for #44 | Open |

## Test report

Run on 2026-12-27 in `v2/` on Windows, against the hosted development Postgres.

| Command | Result |
|---|---|
| `npm run lint` | pass (33 s) |
| `npm run typecheck` | pass (39 s) |
| `npm test` | pass: 1493 tests in 99 files (22 s) |
| `npm run build` | pass (20 s) |
| `npm run package:extension` | pass: a VSIX with the bundle, manifest, readme and icon |
| `npm run test:db`, in three shards | 493 of 494 passed. The one that failed passed three times when its file ran alone |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:api:check`, `docs:lint`, `rbac:check` | pass |
| `ruff check`, `ruff format --check` (orchestrator) | pass |
| `mypy` (orchestrator) | **not run**: Windows Application Control blocks its library. No Python changed; CI runs it |
| `pytest` (orchestrator), in two halves | 446 of 447 passed. The one that failed passed three times when its file ran alone |
| Browser tests, on a new database and with the one retry CI allows | pass: 8 tests, one of them on its retry |

This work changes none of the code behind the three unsteady tests:

- `events.db.test.ts` waits one second for each event, which is sometimes too short for a hosted database under load.
- `test_ai_client.py` failed because Windows ran out of socket buffers while five test suites ran at once.
- `stories.spec.ts` saw "No stories yet" twice while the page was still streaming.

The CI link check (`lychee`) is not installed locally; CI runs it on the pull request.

New or changed tests:

- `discovery.test.ts` (core): each convention, which files are duplicates and in what order, and files that do not parse.
- `catalogSync.test.ts` (contracts): what a sync accepts, and ten kinds of bad body.
- `sync.db.test.ts` (API): the entries sent to the orchestrator, the audit entry, roles, a linked repository, a large
  body, and an orchestrator that refuses, answers nonsense or is missing.
- `workspace.test.ts`: the files of each convention, what is left out, and why a file cannot be used.
- `discovery.test.ts` (extension): the view, the Problems panel, and following changed and deleted files and folders.
- `sync.test.ts`: what is sent and where, choosing a folder and project, and every way to stop or be refused.
- `client.test.ts`, `connection.test.ts`: the new calls, and a token that stops working during one.
- `activity.test.ts` (web): the sentence for the new audit entry.

Checked by hand:

- In a separate VS Code 1.151 window, the extension registered its view and commands, reported the right problems, and
  followed a fixed file, a new file in the root and a deleted folder. The last one failed at first and led to a fix.
- The extension's client synced the 45 definitions of this repository through the real API and orchestrator, on a
  temporary database. A second sync changed nothing, and leaving one file out removed one entry.
- **Not checked:** nobody has gone through the prompts of a sync, or looked at the view, in VS Code itself.

To rerun: `npm test`, and `npm run test:db -- apps/api/src/catalog`.

## Known limitations and follow-ups

- Files ignored by `.gitignore` are discovered locally, although the GitHub import leaves them out.
- Linking a repository later replaces the entries synced from VS Code, at its first sync.
- A warning about a missing description is common for `AGENTS.md`, which rarely has one. The agent then starts
  switched off, as with the GitHub import.
- A file that is broken at the moment of a sync loses its entry on the platform, unless a workflow uses it. The
  confirmation names such files.
- Problems are shown on the first line of a file, not where the YAML breaks.
- Governed runs, the MCP server and the platform views are [#44](https://github.com/Rajnish-J/ADLC/issues/44).
