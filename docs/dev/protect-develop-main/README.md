# Protect develop and main

## Overview

Until now, the checks in CI were advice: a pull request could be merged with a failing one, and anybody with write access
could push to `develop` or `main` directly. GitHub now enforces the checks, and Dependabot reports vulnerable packages and
opens pull requests that fix them.

- Issue: [#138 Protect develop and main, and switch on Dependabot security updates](https://github.com/Rajnish-J/ADLC/issues/138).
  It stands alone, without a parent spec. The [security review](../../SECURITY_REVIEW.md) (#46) found the gap
- Branch: `feat/protect-develop-main`, pull request [#143](https://github.com/Rajnish-J/ADLC/pull/143)
- How to work with it: [Branch protection](../../DEPLOYMENT.md#branch-protection) in DEPLOYMENT

## What was built

### #138 Protect develop and main

Commit `0896ebe`, and three settings on GitHub.

- **A ruleset for `develop` and `main`** (id `30626429`). It requires a pull request and seven checks, and blocks force
  pushes and deletion. Nobody can bypass it. Its content is in `.github/rulesets/develop-and-main.json`.
- **`ci.yml` runs on every pull request.** It had a path filter. A required check that never starts stays pending, so a
  pull request that changed only `.claude/`, for example, could never have been merged.
- **Dependabot alerts and security updates** are on.
- **A test** keeps the ruleset file and the workflows in step.

## Files changed

| Area | Files |
|---|---|
| CI | `.github/workflows/ci.yml`, `.github/rulesets/develop-and-main.json` (new) |
| Tests | `v2/tests/branch-ruleset.test.ts` (new) |
| Packages | `v2/package.json`, `v2/package-lock.json` |
| Docs | `DEPLOYMENT.md`, `SECURITY_REVIEW.md`, `THREAT_MODEL.md` |

## Architecture and decisions

Decided by the author:

| Question | Decision |
|---|---|
| Remove the path filter, or let administrators bypass the ruleset? | Remove it for pull requests. It stays for pushes to `main` |
| Require the six checks of the issue, or `Vendor names` too? | All seven. `Vendor names` was added after the issue was written |
| May an administrator bypass the ruleset? | No. In an emergency, it is disabled and enabled again |
| When to change the settings? | Before the pull request, so that they could be checked |

Choices made on the way, and approved with the plan:

- **No approval is required.** The repository has one collaborator, and nobody can approve their own pull request.
- **A branch may be behind its base.** Otherwise `main` would have to be merged back into `develop` for each release.
- **Checks count only from GitHub Actions** (app `15368`), so no other app can report one under the same name.
- **The ruleset is kept in the repository,** although GitHub does not read the file. It can be reviewed and applied again.
- **`js-yaml` became a development dependency of the root,** because the test reads the workflows. `@adlc/core` already
  used it, and the installed version is the same.

## How to run and use it

Work as before: a branch, a pull request, and a merge once the checks pass. To see the rules of a branch:

```bash
gh api repos/Rajnish-J/ADLC/rules/branches/develop
```

[DEPLOYMENT](../../DEPLOYMENT.md#branch-protection) says how to change the ruleset, how to rename a required job, and what
to do when a check blocks an urgent merge.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #138 | A ruleset for `develop` and `main` requires a pull request and the checks, and blocks force pushes and deletion | Ruleset `30626429`, `develop-and-main.json` | `GET /rules/branches/develop` and `/main` list the four rules and the seven checks; `branch-ruleset.test.ts` | Done |
| 2 | #138 | The path filter of `ci.yml` is dealt with first | `ci.yml` | `branch-ruleset.test.ts`, "starts on every pull request" | Done |
| 3 | #138 | Dependabot alerts and security updates are on | Repository settings | `GET /vulnerability-alerts` answers 204, `GET /automated-security-fixes` answers `enabled: true` | Done |

## Test report

In CI on 2026-12-27, for `d72870a` ([run 52106219743](https://github.com/Rajnish-J/ADLC/actions/runs/52106219743) and
[run 52106219762](https://github.com/Rajnish-J/ADLC/actions/runs/52106219762)):

| Job | Result |
|---|---|
| JavaScript: lint, typecheck, unit tests, build, migrate and seed twice, database tests, migration check | pass: 1,684 unit tests and 1 skipped, 495 database tests |
| Browser | pass: 10 tests |
| Python: ruff, mypy, pytest | pass: 453 tests |
| Docs: markdownlint, API reference, links | pass |
| Dependency audit | pass: nothing high in npm, nothing known in 63 Python packages |
| Secret scan | pass: no leaks in 252 commits |
| Vendor names | pass |

On Windows, against the hosted development database, on 2026-12-27:

| Command | Result |
|---|---|
| `npm run lint`, `typecheck`, `build` | pass (47 s, 52 s, 19 s) |
| `npx vitest run` | pass: 1,685 tests (46 s) |
| `npm run test:db`, with 16 workers | pass: 495 tests (167 s) |
| `npm run db:migrate` and `db:seed`, twice; `db:generate` | pass, and no migration is missing |
| `npm run docs:lint`, `docs:api:check`, `rbac:check`, `vendor:check` | pass |
| `npm audit --audit-level=high` | pass |
| `ruff check`, `ruff format --check`, `mypy` | pass |
| `pytest`, `npm run test:e2e` | could not start: Windows blocks the database driver (`psycopg`), and `uv` is not installed. They passed in CI |

New tests, in `branch-ruleset.test.ts` (17):

- The ruleset is active on both branches, has the four rules, and lets nobody bypass it.
- It requires exactly the seven checks, from GitHub Actions only.
- Each required check is one job, in a workflow that starts on every pull request.

With the path filter put back, or a required job renamed, the tests fail. This was tried out.

## Known limitations and follow-ups

- **The test reads the file, not GitHub.** A change made only in the settings is not noticed.
- **A force push or a deletion was not tried** on the real branches. The rules were read back from GitHub.
- **A new high advisory can block every merge** through `Dependency audit`, until it is fixed or recorded.
- **Dependabot reports two advisories** in development tools: `esbuild` (medium, through `drizzle-kit`) and `katex` (low,
  through `markdownlint-cli2`).
- **Actions in `ci.yml` are still named by tag:** [#137](https://github.com/Rajnish-J/ADLC/issues/137).
- The [release notes](../../RELEASE_NOTES.md) of v0.1.0 still say that branches are not protected. That was true for that
  release.
