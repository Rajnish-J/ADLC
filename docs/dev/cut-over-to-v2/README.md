# Cut over to v2

## Overview

v2 replaces v1. The last v1 helpers, which worked only with Azure DevOps, are gone. CI now fails when a file names the
cloud vendor of v1, and the notes for the first release are written.

- Sub-issue: [#48 Remove Azure and legacy code, cut over to v2](https://github.com/Rajnish-J/ADLC/issues/48). Everything
  is done except publishing the release, which waits for `develop` to be merged into `main`.
- Parent spec: [#73 Launch, security and Azure removal](https://github.com/Rajnish-J/ADLC/issues/73). #48 is its last task.
- Branch: [`feat/cut-over-to-v2`](https://github.com/Rajnish-J/ADLC/tree/383363dd86f02f8f65abb38270d5466154392540)

The v1 code itself (`apps/`, `packages/`, `services/`, `spike/`, the root `package.json` and `azure-pipelines.yml`) left the
tree earlier, in [#76](https://github.com/Rajnish-J/ADLC/pull/76). It is kept at the tag `legacy-v1`.

## What was built

### #48 Cutover (`938ffca`)

**Deleted.** `.claude/agents/azure-agent/` (five agents), `.claude/scripts/` (the Azure DevOps scripts) and
`.claude/config/projects.example.json`, which only those scripts read.

**Reworded.** Phase 3 of `.claude/WORKFLOW.md` describes planning in GitHub Issues, and its rows for deleted agents and for
skills that do not exist here are gone. The stakeholder reporter, feature prioritizer and bug reporter agents work with
GitHub Issues. The security scanner has another example of a secret.

**The check.** [`vendor-names.mjs`](../../../v2/scripts/vendor-names.mjs) reads every file that git tracks or would add. It
fails when a path or a line has `azure`, `entra`, `foundry` or `msal` in it, and prints `path:line`.
[`vendor-names.yml`](../../../.github/workflows/vendor-names.yml) runs it on every pull request.

- `entra` counts only as a word or as a part of a camelCase name, because "central" contains it.
- Hashes in lock files are left out. They are random text, so `msal` turns up in one sooner or later.
- It needs no packages, so its CI job has no install step.

**The root.** A test fails when git tracks a v1 folder or a `package.json` beside `v2/`.

**Docs.** [Release notes](../../RELEASE_NOTES.md) for v0.1.0, and updates to the README, USAGE, DEPLOYMENT and the
[removal note](../../removed-in-v2.md).

## Files changed

38 files, 306 lines added and 1,658 removed. No product code, schema or existing test changed.

| Area | Files |
| --- | --- |
| Deleted | `.claude/agents/azure-agent/`, `.claude/scripts/`, `.claude/config/` |
| Claude Code helpers | `.claude/WORKFLOW.md`, four `AGENT.md` files |
| Check | `v2/scripts/vendor-names.mjs`, `v2/scripts/vendor-names.d.mts`, `v2/package.json`, `.github/workflows/vendor-names.yml` |
| Tests | `v2/tests/vendor-names.test.ts` (new), `v2/tests/workspace.test.ts` (one test added) |
| Docs | `docs/RELEASE_NOTES.md` (new), `README.md`, `docs/USAGE.md`, `docs/DEPLOYMENT.md`, `docs/removed-in-v2.md` |

## Architecture and decisions

Decisions the author made:

| Question | Decision | Rejected |
| --- | --- | --- |
| The issue says delete, and a comment of 2026-12-21 says that the Azure removal is cancelled | Delete the helpers. Azure can come back as one provider among several | Keeping them, and leaving `.claude/` out of the check |
| What may the check skip? | The removal note, the archives (`docs/legacy-v1/`, `docs/wayfinder/`, `docs/dev/`, `docs/research/`), and an exact list of files | Skipping every test file, or nothing but the note |
| "Root workspace points at `v2/`" | Met, because `v2/package.json` is the only workspace. A test keeps it so | A root `package.json` that forwards to `v2/` |
| When are the release notes published? | After `develop` is merged into `main`, as v0.1.0 | Now, as v2.0.0, or on the tag `legacy-v1` |

The check has its own workflow because `ci.yml` runs only for changes to `v2/`, the docs and itself. A pull request that
changes only `.claude/` or `CLAUDE.md` would pass unchecked.

## How to run and use it

```bash
npm run vendor:check   # from v2/
```

When it fails, describe the thing without the name. If a file really needs the name, such as a test that a v1 value is
refused, add its exact path to `ALLOWED_FILES` in `vendor-names.mjs`. A test fails when an entry is no longer needed.

To publish the release, after `develop` is merged into `main`, from the root of the repository:

```bash
gh release create v0.1.0 --target main --title "v0.1.0" --notes-file docs/RELEASE_NOTES.md
```

The links in the notes point at the tag `v0.1.0`, so they work once the release exists.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #48 | Delete legacy `apps/`, `packages/`, `services/`, `spike/` and `azure-pipelines.yml` | Deleted in #76 | `workspace.test.ts`, "has no workspace or v1 folder beside v2/"; the check refuses the name of the pipeline | Done |
| 2 | #48 | Delete ADO scripts and `.claude/agents/azure-agent` | Deleted in `938ffca` | The check covers `.claude/` | Done |
| 3 | #48 | Root workspace points at `v2/` | `v2/package.json` is the only workspace | As 1 | Done |
| 4 | #48 | CI fails if `azure`, `entra`, `foundry` or `msal` appears outside the removal note | `vendor-names.mjs`, `vendor-names.yml`, with the exceptions above | `vendor-names.test.ts`; a name added to `CLAUDE.md` and a file named `msal.txt` made it exit 1 | Done |
| 5 | #48 | Tag the legacy commit for reference and publish release notes | Tag `legacy-v1` is on GitHub. `docs/RELEASE_NOTES.md` is written | `git ls-remote --tags origin` | Partial: the release waits for `main` |
| 6 | #48 | Fresh clone runs the #45 smoke path | Nothing needed | A clone of `938ffca`, with `npm ci`, `uv sync`, migrate, seed and `test:smoke`: 2 passed | Done |
| 7 | #73 | A grep gate proves no Azure reference remains | As 4 | As 4 | Done |

## Test report

Run on 2026-12-27 on Windows, for `938ffca`, against the hosted development database and with the `libpq` of PostgreSQL 17:

| Command | Result |
| --- | --- |
| `npm run lint`, `typecheck`, `build` | pass |
| `npm test` | pass: 1,668 tests in 111 files (1,629 in 110 before) |
| `npm run test:db` | pass: 495 tests in 39 files |
| `npm run test:smoke`, from a fresh clone | pass: 2 tests |
| `npm run test:e2e` | 8 of 10. `projects.spec.ts` and `stories.spec.ts` failed, see below |
| `npm run vendor:check`, `docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `npm run db:generate -w @adlc/api` | no new migration |
| Links and anchors in the linted docs, by a script | 200, none broken |
| `npm audit --audit-level=high`, `uv audit --locked` | pass |
| `ruff check`, `ruff format --check`, `mypy` (orchestrator) | pass |
| `pytest` (orchestrator), in five parts at the same time | pass: 453 tests, as before the change |

**The two browser tests that failed** are not caused by this work, which changes no product code and no browser test. Both
failed again on a second run. The author decided to go on, and to fix them separately. CI runs them on a new database.

- `projects.spec.ts` expects "Demo Project" on the dashboard. The dashboard shows six projects, and on a development
  database with many test projects it is not among them. The
  [smoke path docs](../end-to-end-smoke-path/README.md#known-limitations-and-follow-ups) have it too.
- `stories.spec.ts:36` finds "No stories yet" twice, while the page has it once a moment later. Two other tests had the same
  problem before.

New tests:

- `vendor-names.test.ts`: the repository is clean; the check finds each name in content and in paths, in any spelling; it
  accepts words such as "central" and hashes in lock files; every exception is still needed.
- `workspace.test.ts`, "has no workspace or v1 folder beside v2/": `v2/` is the only workspace.

## Known limitations and follow-ups

- **Publish the release** after the merge into `main`, then close #48 and #73.
- **Fix `projects.spec.ts` and `stories.spec.ts`,** so that `test:e2e` passes on a development database.
- **`Vendor names` is not a required check yet.** Nothing protects `develop` and `main`
  ([#138](https://github.com/Rajnish-J/ADLC/issues/138)). DEPLOYMENT lists the checks to require.
- The titles of #48 and #73 name the vendor. Do not copy them into `docs/DEVELOPMENT.md` or another page that is checked.
- `.claude/WORKFLOW.md` still names many skills that are not in this repository. That was so before.
