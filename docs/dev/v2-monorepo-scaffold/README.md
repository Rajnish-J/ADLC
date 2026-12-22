# v2 monorepo scaffold

## Overview

This sets up the `v2/` workspace that every later v2 task builds in: the folder layout, shared TypeScript,
lint and format settings, a test runner, and one command each to type-check, lint, test and build.

- Sub-issue: [#2 Scaffold the v2 monorepo and toolchain](https://github.com/Rajnish-J/ADLC/issues/2)
- Parent spec: [#64 Foundation and developer platform](https://github.com/Rajnish-J/ADLC/issues/64). This work covers
  **only #2**. The local database stack (#3), migrations and seed (#4) and CI (#5) are still to do.
- Branch: `feat/v2-monorepo-scaffold`

## What was built

### #2 Scaffold the v2 monorepo and toolchain (`bdbc908`)

| Path in `v2/` | Package | What it does today | Filled in by |
|---|---|---|---|
| `packages/core` | `@adlc/core` | Exports `PLATFORM_NAME` | later tasks |
| `packages/contracts` | `@adlc/contracts` | Exports `API_TITLE`, built from core | #6, #51, #7, #8 |
| `apps/api` | `@adlc/api` | Exports `serviceInfo`; no HTTP server | #19 |
| `apps/web` | `@adlc/web` | Next.js app with one page showing the product name | #33 |
| `apps/extension` | `adlc-extension` | Activates and returns the platform name; no commands | #42 |
| `services/orchestrator` | `adlc-orchestrator` | Python project with its tools configured; no service | #27 |

The placeholder exports exist to prove that packages can import each other in type-checking, tests and builds.

### Wayfinder sync fix (`8442aa7`)

Refreshing `docs/wayfinder/` for this work exposed a bug. On GitHub, tasks had moved from being sub-issues of their
epic to being sub-issues of their spec. `sync.mjs` only read the epic's direct children, so it deleted all 51 task
files. It now reads both levels. The refresh also picked up label, parent and assignee changes made on GitHub.

## Files changed

| Area | Files |
|---|---|
| Workspace root | `package.json`, `package-lock.json`, `.nvmrc`, `.editorconfig`, `tsconfig.base.json`, `tsconfig.json`, `eslint.config.mjs`, `.prettierrc.json`, `.prettierignore`, `vitest.config.ts` |
| Shared packages | `packages/core`, `packages/contracts` |
| Apps | `apps/api`, `apps/web`, `apps/extension` |
| Orchestrator | `services/orchestrator` (`pyproject.toml`, `uv.lock`, `.python-version`, `app/`, `tests/`) |
| Tests | `tests/workspace.test.ts` and one `src/*.test.ts` each in core, contracts, API and extension |
| Repository | Root `README.md`; `docs/wayfinder/` (script fix and refresh) |

## Architecture and decisions

```mermaid
graph LR
  core["packages/core"] --> contracts["packages/contracts"]
  core --> api["apps/api"]
  contracts --> api
  core --> web["apps/web"]
  contracts --> web
  core --> extension["apps/extension"]
  contracts --> extension
  orchestrator["services/orchestrator (Python, separate toolchain)"]
```

Arrows point from a package to the packages that depend on it. The web app and the extension declare
`@adlc/contracts` but do not import it yet.

- **Shared packages are used in built form.** Other packages import `dist/`, so the root `typecheck` and `test` scripts
  build core and contracts first. Workspaces are listed in dependency order because `npm run build` follows that order.
- **ESM throughout,** except the extension bundle, which esbuild writes as CommonJS (`dist/extension.cjs`).

| Decision | Choice | Why |
|---|---|---|
| Node version (author) | 24 in `.nvmrc`; `engines` accepts `^22.13.0 \|\| >=24` | Issue #2 says "Node 20+", but Node 20 is end-of-life and Vitest 5 does not support it |
| Package scope (author) | `@adlc/*` | Matches the product and stays distinct from v1's `@sdlc/*` |
| TypeScript | 6.0, not 7 | typescript-eslint supports versions below 6.1 only |
| Test runner | Vitest | Replaces v1's `tsx --test` |
| Root scripts | TypeScript only | A clean checkout does not need Python or uv |
| `.gitignore` | The one at the repository root | It already covers `v2/`; a second copy could drift |

There is no ADR: the task does not touch a boundary that requires one (auth, RBAC, repository tokens, orchestrator).

## How to run and use it

You need Node 24 (or 22.13+). For the orchestrator you also need [uv](https://docs.astral.sh/uv/). No environment
variables are required yet.

```bash
cd v2
npm install
npm run typecheck
npm run lint          # npm run format fixes formatting
npm test
npm run build
npm run dev -w @adlc/web     # http://localhost:3000
```

Before the first `dev` run, build the shared packages with `npm run build:packages` (typecheck, test and build all do this).

```bash
cd v2/services/orchestrator
uv sync
uv run ruff check .
uv run ruff format --check .
uv run mypy
uv run pytest
```

To add a TypeScript package: create its folder, extend `tsconfig.base.json`, add it to `workspaces` in
`v2/package.json` after the packages it depends on, and add it to `TS_PACKAGES` in `tests/workspace.test.ts`. If it is a
shared package, also add it to the `build:packages` script.

## Traceability

| # | Source | Criterion | Implementation | Proof | Status |
|---|---|---|---|---|---|
| 1 | #2 | `v2/` contains the six required folders | `v2/apps`, `v2/packages`, `v2/services` | `workspace.test.ts`, layout tests | Done |
| 2 | #2 | npm workspaces; Node pinned in `.nvmrc` and `engines` | `v2/package.json`, `v2/.nvmrc` | `workspace.test.ts`, root package.json tests | Done (Node 24 / 22.13+, author decision) |
| 3 | #2 | Shared tsconfig, ESLint, Prettier, `.editorconfig`, `.gitignore` | `v2/` root files; repository `.gitignore` | tsconfig tests; `npm run lint`; `git check-ignore` on v2 build output and `.env` | Done |
| 4 | #2 | Root scripts `typecheck`, `lint`, `test`, `build` | `v2/package.json` | Script tests; each one run from a clean clone | Done |
| 5 | #2, #64 | No file under `v2/` imports the legacy tree | No such imports | Import-boundary tests; a deliberate bad import made them fail | Done |
| 6 | #2 | `npm install` and `npm run typecheck` pass from a clean checkout | `v2/package-lock.json`, `typecheck` script | Run in a clean clone with nothing built | Done |
| 7 | #64 | Fresh clone installs, migrates, seeds and runs every service | Not in this work | #3, #4 | Open |
| 8 | #64 | CI is green on a clean pull request | Not in this work | #5 | Open |
| 9 | #64 | Migrations and seed are idempotent | Not in this work | #4 | Open |

## Test report

Run on 2026-12-22 at `bdbc908`, with Node 24.22.2 and Python 3.12.3. JavaScript checks ran in clean clones.

| Command | Result | Time |
|---|---|---|
| `npm install` and `npm ci` | Pass, 0 known vulnerabilities | 8 s for `npm ci` |
| `npm run typecheck` | Pass | 4.5 s (repeat run) |
| `npm run lint` | Pass | 1.2 s |
| `npm test` | 23 of 23 tests pass, 5 files | 1.5 s |
| `npm run build` | Pass, all 5 packages | 6.2 s |
| `uv run ruff check .` and `ruff format --check .` | Pass | not recorded |
| `uv run mypy` | Pass, 2 files | not recorded |
| `uv run pytest` | 1 of 1 passes | under 1 s |

Checked by hand: the built web app served its page with status 200, and the bundled extension loaded and activated in
Node (not inside VS Code).

| Test file | What it proves |
|---|---|
| `v2/tests/workspace.test.ts` | Required layout, shared tsconfig, workspaces, Node version, root scripts, and no imports from outside `v2/` or from `@sdlc/*` |
| `v2/packages/core/src/index.test.ts` | Core resolves through its package export |
| `v2/packages/contracts/src/index.test.ts` | Contracts can use core |
| `v2/apps/api/src/index.test.ts` | The API can use both shared packages |
| `v2/apps/extension/src/extension.test.ts` | The extension activates and deactivates |
| `v2/services/orchestrator/tests/test_app.py` | The service name matches `pyproject.toml` |

## Known limitations and follow-ups

- **No CI yet (#5).** These results come from local runs. Node 22.13, the lowest supported version, has not been tested.
- **The import-boundary test covers TypeScript and JavaScript only,** not Python.
- **TypeScript 7** has to wait for typescript-eslint support.
- **The extension publisher is a placeholder** (`adlc`). Choose the real one before publishing.
- **The wayfinder sync has no automated test,** and it still treats a failed GitHub API call as an empty list. Check
  `git diff` after running it.
