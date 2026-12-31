# Documentation and ADRs for launch

## Overview

The v2 docs were written on 2026-12-22, when little of v2 ran. Since then the API, the orchestrator, the web app and the
extension shipped, but the guides still listed them as planned, and the orchestrator ADR was still a proposal. This work
brings the guides and the ADRs in line with the code, and closes the last open criterion of #47.

- Sub-issue: [#47 Documentation and ADRs](https://github.com/Rajnish-J/ADLC/issues/47)
- Parent spec: [#73 Launch, security and Azure removal](https://github.com/Rajnish-J/ADLC/issues/73). This work covers
  **only #47**.
- Branch: [`feat/documentation-adrs-launch`](https://github.com/Rajnish-J/ADLC/tree/77d2676c903592772ec4b40407a173845be1a4c8)
- Builds on [the first part of #47](../documentation-and-adrs/README.md) (pull request
  [#87](https://github.com/Rajnish-J/ADLC/pull/87)), which made the guides, the removal note, the generated API reference
  and the `Docs` job in CI.

## What was built

### #47 Documentation and ADRs (`eccca6d`, `84a12dc`)

**ADRs.** Each was read against the code:

| ADR | Change |
| --- | --- |
| [0008 Orchestrator](../../adr/0008-orchestrator.md) | Accepted, and corrected. See the table below |
| [0006 Identity and session](../../adr/0006-identity-linking-and-session-model.md) | New section "Not built yet": linking from Settings, account deletion, notifications, cancelling runs on lost access, managing sign-up |
| [0009 GitHub integration](../../adr/0009-github-integration.md) | New section "Not built yet": connecting an installation of the app, and `GITHUB_APP_SLUG`. Disconnecting does not revoke the grant at GitHub, as the text had said |
| [0005 Environment](../../adr/0005-environment-loading.md), [0010 Permissions](../../adr/0010-role-based-access-control.md) | Notes about finished work replaced |
| [0007 AI provider](../../adr/0007-ai-provider.md) | None needed |

What ADR 0008 said, and what the code does:

| Proposal | Code |
| --- | --- |
| Runs whose process died in the middle of a step are recovered | They fail, because the step may already have changed something. Only waiting runs go on |
| More than one replica needs lease columns on `runs` | Postgres advisory locks tell which runs are alive |
| Permissions and audit stay in the gateway | The orchestrator checks catalog changes again. Audit stays in the gateway |
| Agent steps have three parts | Five graph nodes, or two without plan approval |
| Harnesses are checked at the start | At the start and at the claim |
| Not mentioned | The report route for live events, the gate policy and failing closed, and the need for a direct database host |

**Guides.**

- [README](../../../README.md): what works today, instead of what was planned.
- [USAGE](../../USAGE.md): what each service and page does, what is off without its settings, the path of a story through a
  run, and how to change permissions.
- [INSTALL](../../INSTALL.md): the sign-in keys, without which nobody can sign in, and three groups of variables that were
  missing.
- [DEPLOYMENT](../../DEPLOYMENT.md): the sign-in settings of production, which images exist, and what is open before a
  first deployment.
- [Removal note](../../removed-in-v2.md), [smoke test](../../SMOKE_TEST.md) and the
  [guide of the extension](../../../v2/apps/extension/README.md): one line each.

`84a12dc` corrects two sentences of the first commit that verification found to be wrong: the API, not only the
orchestrator and the seed, writes the starting catalog of a new project.

## Files changed

| Area | Files |
| --- | --- |
| ADRs | `docs/adr/README.md`, `0005`, `0006`, `0008`, `0009`, `0010` |
| Guides | `README.md`, `docs/USAGE.md`, `docs/INSTALL.md`, `docs/DEPLOYMENT.md`, `docs/SMOKE_TEST.md`, `docs/removed-in-v2.md`, `v2/apps/extension/README.md` |
| Ship-check | This page, `docs/DEVELOPMENT.md`, `docs/dev/documentation-and-adrs/README.md` (a link), `docs/wayfinder/` |

No code, schema, configuration or test changed.

## Architecture and decisions

Nothing in the architecture changed. Decisions the author made:

| Question | Decision | Rejected |
| --- | --- | --- |
| What does the work cover? | The ADRs and the stale guides | Only the ADRs |
| How is ADR 0008 accepted? | Corrected in place, as 0007 and 0009 were | A list of amendments at its end, or a new ADR that replaces it |
| What about decisions that are not built? | A dated section "Not built yet" in the ADR. The decisions stay | Leaving the ADRs as they were |
| The two wrong sentences | An extra commit | Stopping before the pull request |

## How to run and use it

Start at the [README](../../../README.md), then INSTALL, USAGE and DEPLOYMENT. After changing a page, run from `v2/`:

```bash
npm run docs:lint        # markdownlint
npm run docs:api:check   # the API reference matches the contracts
```

Links are checked by the `Docs` job in CI. When something listed under "Not built yet" is built, remove it from that list
in the same pull request.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #47 | README, INSTALL, USAGE and DEPLOYMENT rewritten for v2 | First written in #87, now brought up to date | `docs:lint`; link check; the commands exist in `package.json` and the variables in `.env.example` | Done |
| 2 | #47 | ADRs: identity/session, AI provider, orchestrator, GitHub integration | `docs/adr/0006`, `0007`, `0008`, `0009`, all accepted | Read against `apps/api/src/{auth,org,repos,ai}` and `services/orchestrator/app` | Done |
| 3 | #47 | Azure removal note listing what was removed and why | `docs/removed-in-v2.md` | Link check | Done |
| 4 | #47 | API reference generated from contracts | `docs/api/contracts.md` | `docs:api:check`; `api-reference.test.ts` | Done |
| 5 | #47 | Docs build/lint passes in CI | `Docs` job in `ci.yml` | Passes locally; the job runs on the pull request | Done |
| 6 | #47 | All docs Azure-free except the removal note | Guides, ADRs and API reference | The search in the removal note finds nothing in them | Done |
| 7 | #73 | Docs cover run, install, usage and deployment | As 1 | As 1 | Done |
| 8 | #73 | A grep gate proves no Azure reference remains | Belongs to #48 | None yet | Open |

## Test report

Run on 2026-12-27 on Windows, from `v2/`. The database tests used the hosted development Postgres.

| Command | Result |
| --- | --- |
| `eslint .`, `prettier --check .` | pass |
| `npm run typecheck`, `npm run build` | pass |
| `npm test` | pass: 1,629 tests in 110 files |
| `npm run test:db`, in three shards | pass: 495 tests in 39 files (168 s) |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| Links and anchors in the linted docs, by a script | 191, none broken |
| `npm audit --audit-level=high`, `uv audit --locked` | pass |
| `ruff check`, `ruff format --check`, `mypy` (orchestrator) | pass |
| `pytest` (orchestrator), `npm run test:e2e`, migrate and seed | not run locally, left to CI |

Windows blocks the database driver of the orchestrator (`psycopg`) on this computer, so `pytest` and the browser tests
cannot run there.

One earlier run of the unit tests, at the same time as nine other checks, had one failure in
`apps/extension/src/runs/checkpoints.test.ts`. On its own, the whole suite passed, and that file passed five times in a
row.

No test was added or changed, because no behavior changed.

## Known limitations and follow-ups

Gaps in the product that this work found or wrote down. The first three have no issue yet.

- **A production database cannot be set up with a command.** Only the demo seed creates an organization, its first admin and
  the built-in agents.
- **Nobody can connect an installation of the GitHub App.** Private repositories need a fine-grained token.
- **Nothing creates invitations,** and the allowed email domains can be changed only through the API.
- Notifications ([#135](https://github.com/Rajnish-J/ADLC/issues/135)) and cancelling runs on lost access
  ([#134](https://github.com/Rajnish-J/ADLC/issues/134)) are open.
- `checkpoints.test.ts` in the extension waits at most a second for a message, and can fail on a busy computer.
- Of #73, [#45](https://github.com/Rajnish-J/ADLC/issues/45) (its local run) and
  [#48](https://github.com/Rajnish-J/ADLC/issues/48) (the cutover, with the search for vendor names in CI) are open.
