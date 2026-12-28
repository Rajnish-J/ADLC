# Security follow-ups

## Overview

The [security review](../../SECURITY_REVIEW.md) ([#46](https://github.com/Rajnish-J/ADLC/issues/46)) left five low-severity
findings open. This work fixes all five on one branch and in one pull request. The issues are standalone: they have no
parent spec.

| Issue | What it asks |
|---|---|
| [#133](https://github.com/Rajnish-J/ADLC/issues/133) | A full Content-Security-Policy for the web app |
| [#134](https://github.com/Rajnish-J/ADLC/issues/134) | Cancel the runs of a person who loses access |
| [#135](https://github.com/Rajnish-J/ADLC/issues/135) | Tell people when an access token is created for them |
| [#136](https://github.com/Rajnish-J/ADLC/issues/136) | Bind stored GitHub credentials to their row |
| [#137](https://github.com/Rajnish-J/ADLC/issues/137) | Pin the actions in `ci.yml` to commits |

- Branch: [`feat/security-follow-ups`](https://github.com/Rajnish-J/ADLC/tree/feat/security-follow-ups)
- Pull request: [#145](https://github.com/Rajnish-J/ADLC/pull/145)

## What was built

### #137: pin the actions in ci.yml (`d84077a`)

- Every action in `.github/workflows/ci.yml` is pinned to a full commit, with its version in a comment. These are the
  commits that `security.yml` and `vendor-names.yml` already use, for `actions/checkout`, `actions/setup-node` and
  `astral-sh/setup-uv`.
- `actions/upload-artifact` is pinned to v4.6.2, and `lycheeverse/lychee-action` to v2.9.0.
- `.github/dependabot.yml` asks Dependabot for a weekly, grouped pull request for the `github-actions` ecosystem. It moves
  the commit and the version comment together.
- `v2/tests/workflows.test.ts` reads every workflow and fails on any `uses:` that is not `owner/repo@<40 hex> # vX.Y.Z`.
  It also checks that `dependabot.yml` covers `github-actions`.

### #136: bind stored GitHub credentials to their row (`2c429b6`)

- `CredentialCipher` (`v2/apps/api/src/repos/cipher.ts`) writes a **`v2:`** envelope. The envelope is
  `v2:<iv>:<tag>:<ciphertext>` in base64, encrypted with AES-256-GCM and `REPO_CREDENTIAL_KEY`. Its additional
  authenticated data is `"<table>:<rowId>"`:
  - `git_connections:<id>` for a token connection;
  - `github_user_tokens:<user_id>` for a user's refresh token, `user_id` being that table's key.
- `encrypt()` and `decrypt()` take that binding. A value copied to another row or table fails the GCM tag check.
- **`v1:` values**, which have no additional data, are still read. `needsRewrite()` says when one should be written
  again:
  - `repositoryToken()` writes a `v1:` token again as `v2:` in the `last_used_at` update it already makes.
  - A refresh token is only read to refresh it, and every refresh writes the new token as `v2:`.
- The id of a new connection is made before the insert (`randomUUID()`), so that the value can name its row.
- Migration `0015_credential_envelope_v2` lets the two check constraints accept `v1:%` or `v2:%`.
- [ADR 0009](../../adr/0009-github-integration.md) describes the envelope.

### #133: a full Content-Security-Policy (`999ed44`, browser test fixed in `c37ebfe`)

- `v2/apps/web/src/csp.ts` builds the policy: `contentSecurityPolicy(nonce, dev)`.
- `v2/apps/web/src/proxy.ts` makes a new 128-bit nonce for every request:
  - It sends the policy on every response, a CSRF refusal included.
  - It also sends the policy in the request headers. Next.js reads the nonce from there and puts it on its own scripts.
  - It passes the nonce on in `x-nonce`.
- The root layout reads `x-nonce` and hands it to `ThemeProvider`, so the one inline script the app writes itself (the
  theme, before first paint) carries the nonce. Reading the headers makes every page dynamic, which they already were,
  because they read the session cookie.
- The `frame-ancestors`-only header left `next.config.ts`, and the other headers stayed there.

The policy:

| Directive | Value | Why |
|---|---|---|
| `default-src` | `'self'` | |
| `script-src` | `'self' 'nonce-…' 'strict-dynamic'`, plus `'unsafe-eval'` with `NODE_ENV=development` | No `unsafe-inline`. React needs `eval` only in development |
| `style-src` | `'self' 'unsafe-inline'` | Monaco, the canvas and the layout set styles at run time. A style cannot run code |
| `img-src` | `'self' data: blob:` | |
| `font-src` | `'self' data:` | next/font bundles the fonts |
| `connect-src` | `'self'` | The API proxy, live events and the HMR socket of `next dev` are same-origin |
| `worker-src` | `'self' blob:` | The Monaco worker is bundled by the app |
| `object-src` | `'none'` | |
| `base-uri` | `'none'` | |
| `form-action` | `'self'` | Sign-out and the dev sign-in post to this origin |
| `frame-ancestors` | `'none'` | As before (ADR 0006, CSRF) |

### #134: cancel the runs of a person who loses access (`62f6381`)

- `cancelRunsWithoutAccess()` in `v2/apps/api/src/runs/revoke.ts` runs **after** the change of access is committed.
  1. It reads the person's open, orchestrator-driven runs: status not `completed`, `failed`, `cancelled` or `expired`.
     It reads them in the given projects, or in all of them.
  2. It reads the person's access again from the database, and keeps a run only if they still pass the same check as
     `ownRun()`: `run.start` on their own run, and an account that is not deleted.
  3. Every other run is cancelled through the orchestrator's `POST /runs/:id/cancel`, as the person who made the change.
     The reason is a sentence that the run keeps in its `error`.
  4. Each cancellation writes `run.cancelled` to the audit log, with `{ reason, startedBy }`, and is announced on the
     event bus.
- It is best effort: a run that ended meanwhile, or an orchestrator that cannot be reached, is skipped and never undoes
  the change of access. The access check on every step and result still stops such a run.
- Callers:
  - `removeMember()` cancels the runs in that project;
  - `updateMember()` cancels them only when the new role may no longer run workflows, which today means viewer;
  - `setOrgRole()`, when an admin becomes a member, cancels the runs in every project where they are not a member who
    may run workflows;
  - a future account deletion calls it for all projects, and the deleted account cancels every run.
- The routes and the chat tools pass the orchestrator client through `RouteOptions.orchestrator` and
  `ChatDeps.orchestrator`.
- **Decided by the author:** signing out everywhere does **not** cancel runs. The person still has access, and the
  extension drives runs with an access token that they may keep. [ADR 0006](../../adr/0006-identity-linking-and-session-model.md)
  says so now.

### #135: tell people when an access token is created for them (`e9e3ccd`, fix in `85fd17f`)

- Migration `0016_notifications` adds a `notifications` table:
  - columns `id`, `user_id`, `kind`, `data jsonb`, `created_at` and `read_at`;
  - the enum `notification_kind` (`token.created`, `identity.linked`);
  - an index on `(user_id, created_at)`.
- `notify()` (`v2/apps/api/src/notifications/service.ts`) is called in the transaction of the change, so both are saved
  or neither:
  - `createAccessToken()` records the token's name, hint, expiry and client;
  - the automatic link at sign-in records the provider.

  The data is parsed with the contract first, so nothing it does not name, such as a token, can be stored.
- `GET /api/v1/notifications` lists the caller's latest 20, newest first, with an `unread` count.
- `POST /api/v1/notifications/read` with `{ upTo }` marks the caller's notifications seen, up to and including that one.
  The comparison on `(created_at, id)` is made in SQL. The first version used a JavaScript `Date`, which drops the
  microseconds, so the given notification stayed unread; CI found it and `85fd17f` fixed it.
- The contract is `v2/packages/contracts/src/notifications.ts`.
- The web app's header has a bell (`NotificationBell.tsx`) with the unread count. Its list links to
  **Settings → Access tokens** or **Account**, and closing the list marks it seen.
- **Decided by the author:** in the web app only, with no email. v2 sends no mail.
- `notifications/service.ts` joins the exceptions of `permissionChecks.test.ts` and `auditCoverage.test.ts`, with the
  reason in [ADR 0010](../../adr/0010-role-based-access-control.md). It writes only the person's own rows, inside an
  audited change or when they mark them seen.

## Files changed

From `git diff --stat origin/develop...HEAD`. There are 54 files: the two Drizzle snapshots make up 11,000 lines, and
the generated API reference 424.

| Area | Files |
|---|---|
| CI | `.github/workflows/ci.yml`, `.github/dependabot.yml`, `v2/tests/workflows.test.ts` |
| Credentials | `apps/api/src/repos/{cipher,connections,userTokens}.ts`, their tests, `commit.db.test.ts` |
| Schema | `apps/api/src/db/schema.ts`, `migrations/0015_credential_envelope_v2.sql`, `migrations/0016_notifications.sql`, `migrations/meta/*`, `db/migrate.db.test.ts`, `services/orchestrator/SCHEMA.md` |
| CSP | `apps/web/src/{csp,proxy}.ts`, `proxy.test.ts`, `nextConfig.test.ts`, `next.config.ts`, `app/layout.tsx`, `components/theme/ThemeProvider.tsx`, `e2e/csp.spec.ts` |
| Runs | `apps/api/src/runs/revoke.ts`, `revoke.db.test.ts`, `projects/{service,routes}.ts`, `org/{service,routes}.ts`, `chat/tools/projects.ts`, `app.ts` |
| Notifications | `packages/contracts/src/notifications.ts` and its test, `apps/api/src/notifications/*`, `auth/{tokens,signIn}.ts`, `signIn.db.test.ts`, `apps/web/src/components/shell/{NotificationBell.tsx,notifications.ts,notifications.test.ts,AppShell.tsx}`, `e2e/notifications.spec.ts`, the audit and permission exception lists |
| Docs | ADR 0006, 0009 and 0010, `USAGE.md`, `DEPLOYMENT.md`, `SECURITY_REVIEW.md`, `THREAT_MODEL.md`, `api/contracts.md`, this page |

## Architecture and decisions

```mermaid
flowchart LR
  B[Browser] -->|request| P[proxy.ts: nonce, CSP, CSRF]
  P -->|x-nonce, CSP| N[Next.js pages]
  N -->|script nonce| B
  W[Web app] -->|PATCH/DELETE member, PATCH org role| A[API services]
  A -->|commit| DB[(Postgres)]
  A -->|after commit: cancelRunsWithoutAccess| O[Orchestrator /runs/:id/cancel]
  A -->|run.cancelled| AU[audit_log]
  A -->|createAccessToken / link: notify in same tx| NT[notifications]
  W -->|GET /notifications| A
```

Decisions:

| Decision | Made by | Alternative rejected |
|---|---|---|
| In-app notifications only | Author | Email: v2 has no mail sender, and it would need a provider and secrets |
| Sign-out everywhere does not cancel runs | Author | Cancelling: the person keeps access, and their extension keeps its token |
| The CSP moves to the proxy, and `nextConfig.test.ts` changes | Author approved | Hashes in `next.config.ts`: Next.js writes inline scripts of its own for each page, which only a nonce covers |
| Migration 0015 widens the credential checks | Author approved | A new column for the binding: the AAD needs none |
| Removing or demoting a member cancels their runs | Author approved | |
| The bell reloads on page, navigation and focus, not by live event | Implementation | A user-scoped event: the event bus and its stream are project-scoped, and changing that is a larger piece of work |
| Fixes as extra commits, not folded in | Implementation | Folding them in would need a force push to an open pull request |

## How to run and use it

- **CSP:** nothing to set. Every answer of the web app has a `Content-Security-Policy` header with a new nonce. In
  development the policy adds `'unsafe-eval'` to `script-src`. A violation shows in the browser console.
- **Bound credentials:** nothing to set. Existing `v1:` tokens keep working and are rewritten as `v2:` when next used.
  With a new `REPO_CREDENTIAL_KEY`, old values decrypt in neither format, as before.
- **Cancelled runs:**
  - Remove a member or make them a viewer under **Project → Members**, or make an org admin a member through
    `PATCH /api/v1/org/members/:id`.
  - Their open runs end as `cancelled`, with the reason as the run's error.
  - **Project → Activity** shows "cancelled a run", by the person who made the change.
- **Notifications:**
  - Create a token under **Settings → Access tokens**, and the bell in the header shows it.
  - API: `GET /api/v1/notifications` and `POST /api/v1/notifications/read` with `{ "upTo": "<id>" }`.
- **Dependabot:** after the merge, Dependabot opens weekly pull requests for the actions, to `develop`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #133 | `script-src` with a nonce or hashes, without `unsafe-inline` | `apps/web/src/csp.ts`, `proxy.ts` | `proxy.test.ts`; `csp.spec.ts` reads the header; no violation in any browser test | Done |
| 2 | #133 | `object-src 'none'`, `base-uri 'none'` and `form-action` are set | `csp.ts` | `proxy.test.ts`, `csp.spec.ts` | Done |
| 3 | #133 | Sign-in, the theme, the code editor and live events work, checked in the browser tests | `layout.tsx`, `ThemeProvider.tsx`, `worker-src`, `connect-src` | `csp.spec.ts` (no violation); the other 10 browser tests pass under the policy | Done |
| 4 | #134 | Removing a member, or taking away the right to start runs, cancels their open runs in that project | `runs/revoke.ts`, `removeMember`, `updateMember` | `revoke.db.test.ts`: removed, demoted to viewer, still a lead | Done |
| 5 | #134 | Losing access to the organization cancels all of their open runs | `cancelRunsWithoutAccess(..., 'all')`; `setOrgRole` | `revoke.db.test.ts`: deleted account, former admin | Done (no route removes a person from the organization yet; account deletion is not built) |
| 6 | #134 | The audit log says why the run was cancelled | `revoke.ts` writes `run.cancelled` with `reason` and `startedBy` | `revoke.db.test.ts` | Done |
| 7 | #134 | Decide whether signing out everywhere also cancels runs, and correct the ADR if not | ADR 0006, Losing access | Decided: no. ADR corrected | Done |
| 8 | #135 | A notification in the web app, by email, or both | `notifications` table and API, `NotificationBell.tsx` | `notifications.db.test.ts`, `notifications.spec.ts` | Done (in the web app) |
| 9 | #135 | Sent for a new token and for an automatic link, says when, never holds the token | `notify()` in `tokens.ts` and `signIn.ts`; the contract | `notifications.db.test.ts` (no token or hash stored), `signIn.db.test.ts`, `notifications.test.ts` (web, the text) | Done |
| 10 | #136 | Table and row id authenticated with the value, under `v2:` | `cipher.ts` | `cipher.test.ts` | Done |
| 11 | #136 | `v1:` values still read, and written again as `v2:` | `cipher.ts` `needsRewrite`, `connections.ts`, `userTokens.ts` | `cipher.test.ts`, `connections.db.test.ts`, `commit.db.test.ts` | Done |
| 12 | #136 | A test shows that a value moved to another row is refused | | `connections.db.test.ts`, `commit.db.test.ts`, `cipher.test.ts` | Done |
| 13 | #137 | Every action in `ci.yml` pinned to a full commit, with the version in a comment | `ci.yml` | `tests/workflows.test.ts` | Done |
| 14 | #137 | Dependabot or a similar tool proposes updates for actions | `.github/dependabot.yml` | `tests/workflows.test.ts` | Done |

14 of 14 criteria done.

## Test report

Local runs were without a database, because `v2/.env` was not in the workspace. The database and browser tests ran in
CI on [#145](https://github.com/Rajnish-J/ADLC/pull/145), against its own Postgres.

| Command | Where | Result |
|---|---|---|
| `npm run lint` | local, CI | Pass |
| `npm run typecheck` | local, CI | Pass |
| `npm test` | local, CI | 116 files, 1,729 passed, 1 skipped |
| `npm run build` | local, CI | Pass, every page dynamic |
| `npm run db:migrate`, `db:seed`, twice | CI | Pass |
| `npm run test:db` | CI | 42 files, 516 passed |
| `npm run db:generate -w @adlc/api` | local, CI | No schema change left |
| `npm run test:e2e` | CI | 12 passed |
| `npm run docs:lint`, `docs:api:check` | local, CI | Pass |
| `npm run vendor:check` | local, CI | Pass |
| `uv run ruff check .`, `ruff format --check`, `mypy` | local, CI | Pass |
| `uv run pytest` | CI, with Postgres | 453 passed |
| Dependency audit, secret scan | CI | Pass |

The first CI run failed three database tests and two browser tests:

- `migrate.db.test.ts` did not list the new table and enum.
- `markNotificationsRead` had the millisecond bug described above. The database test and the bell's browser test caught
  it.
- In `csp.spec.ts`, Ctrl+S right after typing did not reach the editor in CI. The step now saves with the button.

`85fd17f` and `c37ebfe` fixed them, and the second run passed every check.

New or changed tests:

| Test | What it proves |
|---|---|
| `v2/tests/workflows.test.ts` | Every action of every workflow is pinned to a commit with its version, and Dependabot covers actions |
| `repos/cipher.test.ts` | `v2:` round trip; another row or table is refused; `v1:` is read and flagged for rewrite; a `v2:` value relabelled `v1:` fails |
| `repos/connections.db.test.ts` | A token copied onto another connection is refused and not used; a `v1:` row is rewritten as `v2:` after use |
| `repos/commit.db.test.ts` | Refresh tokens are stored as `v2:`; a `v1:` one is rewritten on refresh; one copied from another user never reaches GitHub |
| `apps/web/src/proxy.test.ts` | The CSRF check is unchanged; a new nonce for each request; the policy on the response and the request; the directives |
| `apps/web/src/nextConfig.test.ts` | The other headers stay; the CSP is no longer in `next.config.ts` |
| `e2e/csp.spec.ts` | Under the policy: sign-in, the theme script, live events and Monaco with its diff worker, with no violation |
| `runs/revoke.db.test.ts` | Removal and demotion cancel only that person's open runs in that project; a role that still runs workflows cancels nothing; a former admin keeps runs where they are a lead; a deleted account loses all; the audit reason; an orchestrator that is away does not stop the removal |
| `notifications/notifications.db.test.ts` | A token notifies its owner only, with no token or hash stored; mark-seen up to an id; another person's id is refused |
| `auth/signIn.db.test.ts` | An automatic link notifies the person |
| `packages/contracts/src/notifications.test.ts` | The schema keeps no unnamed data, such as a token |
| `components/shell/notifications.test.ts` | The text of each notification, and the badge |
| `e2e/notifications.spec.ts` | A token created in the web app shows under the bell, and closing the list marks it seen |
| `db/migrate.db.test.ts` | Lists the new table and enum |

To rerun them, run these from `v2/`:

- `npm test` for the unit tests;
- `npm run test:db` and `npm run test:e2e`, which need `DATABASE_URL` in `v2/.env` and a migrated, seeded database;
- `npx playwright test csp notifications` for only the new browser tests.

## Known limitations and follow-ups

- **The bell has no live update.** It loads on each page, after navigation and when the window gets focus. A
  user-scoped live event would need the event bus and its stream to carry events that belong to no project.
- **No email notifications.** The author decided against email; v2 has no mail sender.
- **Account deletion and leaving the organization are not built.** When they are, they call
  `cancelRunsWithoutAccess(..., 'account_deleted')` for all projects. ADR 0006 lists them under "Not built yet".
- **Runs driven by the extension** (`driver = 'extension'`) are not cancelled. The API creates none today, and the
  orchestrator cannot cancel them.
- **Inline styles stay allowed** in the policy, because Monaco needs them.
