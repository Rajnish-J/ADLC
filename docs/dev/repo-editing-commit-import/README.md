# Code editing, commit, branch and catalog import

## Overview

A developer can change a small piece of code from the platform and commit it to GitHub without a local checkout, create a
branch, and have the agents and skills defined in the repository show up in the project's catalog.

- Spec: [#71](https://github.com/Rajnish-J/ADLC/issues/71), GitHub repository integration
- Sub-issue: [#41](https://github.com/Rajnish-J/ADLC/issues/41), the last one of the spec. Earlier ones:
  [#40](../github-provider-core/README.md) and [#26](../repository-endpoints/README.md)
- Branch: [`feat/repo-editing-commit-import`](https://github.com/Rajnish-J/ADLC/tree/a44cab4dfec8039f38f4a6e08de3ef86a165fe20)

There is no user interface yet. The code editor and the "Connect GitHub" button belong to
[#39](https://github.com/Rajnish-J/ADLC/issues/39).

## What was built

| Commit | What |
|---|---|
| `1ae963f` | Connecting a GitHub account, commit, branch creation, catalog import |
| second commit on the branch (`fix(repo)`) | Clear errors instead of a 500 when the user cannot read the repository or GitHub is unreachable |

### Connecting a GitHub account

Commits and branches are made with the user's own GitHub token ([ADR 0009](../../adr/0009-github-integration.md)), so
GitHub enforces their repository rights and branch protection. There is no fallback to the installation token or a
personal access token.

- The web app starts an authorization with state and PKCE, using a flow cookie of its own, and hands the returned code to
  the API. No GitHub token reaches the web app.
- The API stores only the refresh token, encrypted. Access tokens are cached in memory.
- A refresh token works once, so a refresh locks the user's row and saves the new one in the same transaction.
- The account must be the one the user signs in with (when they use GitHub sign-in) and nobody else's.

### Commit and branch

- A commit takes the caller's drafts of up to 50 files. The real tip of the branch is fetched into a temporary bare
  repository and every file is compared with the version its draft started from.
- The platform user is author and committer. File modes are kept. The push is never forced, and is retried once when the
  branch moved in between.
- Afterwards the mirrored files follow at once, other people's drafts of those files are flagged, and a sync is queued.
- A branch is created only when the name is free. When the source branch is already mirrored, its files are copied.

### Catalog import

After a sync that includes the default branch, the API reads the definition files from the mirror, parses them with
`@adlc/core/discovery` and sends them to the orchestrator, which is the only writer of the catalog. Nothing discovered is
ever executed.

| Read from | Becomes |
|---|---|
| `.claude/agents/**/*.md` | agent |
| `.claude/skills/**/SKILL.md` | skill |
| `AGENTS.md`, `agent.yaml` or `agent.yml`, anywhere | agent |
| `.github/agents/**/*.agent.md` | agent |
| `.cursor/rules/**/*.mdc` | agent |

- A new agent without problems is switched on; one with problems is off. Existing switches are kept.
- A slug taken by a built-in or platform entry gets a `repo-` prefix.
- An entry whose file is gone is removed, unless one of the project's workflows uses it. Then it is kept and marked.
- Unlinking the repository removes the entries the same way.

## Files changed

| Area | Files |
|---|---|
| API | `repos/commit.ts`, `repos/userTokens.ts`, `repos/catalogImport.ts` (new); `repos/{git,github,jobs,link,routes,sync,code}.ts`, `orchestrator/client.ts`, `server.ts`; `auth/permissionChecks.test.ts` |
| Web | `server/auth/githubConnect.ts` and two routes under `app/api/auth/github/connect/` (new); `server/auth/{flowCookie,github}.ts` |
| Shared | `packages/core/src/discovery/` (new), `packages/contracts/src/repositories.ts` |
| Orchestrator | `app/catalog/imports.py` (new), `app/catalog/{models,routes}.py`, `app/{main,security}.py` |
| Docs and setup | `docs/api/contracts.md`, [ADR 0010](../../adr/0010-role-based-access-control.md), `v2/.env.example` |

## Architecture and decisions

```mermaid
flowchart LR
  Web[Web app] -->|code and PKCE verifier| API
  API -->|user token: fetch, push| GitHub
  API -->|mirror| DB[(Postgres)]
  API -->|parsed definitions| Orch[Orchestrator]
  Orch -->|agents, skills| DB
```

Decisions made by the author:

- **User tokens for writes**, as ADR 0009 says. The repository's read credential was not raised to write access.
- **The orchestrator writes imported entries**, through `POST /catalog/import`. Writing them from the API would have
  broken the single-writer rule of the [catalog](../catalog-ownership/README.md).
- **Default branch only.**
- **`.github/copilot-instructions.md` is not imported.** The legacy app did; the issue does not list it.
- **`repos/userTokens.ts` is an exception of the permission guard test.** It writes only the caller's own authorization,
  so there is no project permission to check. The audit entry is still written.

`POST /catalog/import` needs the shared token but no user, because a sync started by a GitHub webhook has none.

New dependencies of `@adlc/core`: `js-yaml` and `picomatch`.

## How to run and use it

### GitHub App setup

On top of the setup for [sign-in](../github-oauth-sign-in/README.md):

1. Add the callback URL `<WEB_URL>/api/auth/github/connect/callback`.
2. Give the app the repository permission **Contents: read and write**.
3. Switch on expiring user tokens.
4. Set `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` and `REPO_CREDENTIAL_KEY`.

### Connect, then commit

Sign in and open `/api/auth/github/connect/start?returnTo=/account`. It comes back with `?github=connected`, or
`?github=<error code>`.

| Endpoint (under `/api/v1`) | Does |
|---|---|
| `GET /me/github-authorization` | Whether an account is connected. Never a token |
| `POST /me/github-authorization` | `{code, codeVerifier}`. Web sessions only |
| `DELETE /me/github-authorization` | Forgets the stored token |
| `PUT /projects/:key/repository/drafts` | Saves an edit (from #26) |
| `GET /projects/:key/repository/draft` | The base, draft and current texts to compare (from #26) |
| `POST /projects/:key/repository/commits` | `{branch, message, paths}` |
| `POST /projects/:key/repository/branches` | `{name, from}` |

Committing and creating branches need the `code.edit` permission (developer and above).

| Error | Meaning |
|---|---|
| 409 `github_authorization_required` | Connect GitHub first |
| 409 `commit_conflict` | A file changed on GitHub. `details` lists the files, and the drafts are flagged |
| 409 `branch_moving` | The branch changed twice while pushing |
| 409 `branch_exists` | The new name is taken |
| 400 `nothing_to_commit` | The drafts equal the branch |
| 403 `branch_protected` | GitHub's branch protection refused the push |
| 403 `github_write_denied` | The user's GitHub account cannot read or write the repository |
| 502 `github_unreachable` | GitHub did not answer |

The full contract is in [the API reference](../../api/contracts.md).

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #41 | Save draft; detect a moved branch and flag a conflict | `saveDraft` in `repos/code.ts`, `flagDrafts` in `repos/sync.ts`, `commitOnTip` in `repos/commit.ts` | `commit.db.test.ts` "flags the draft instead of overwriting"; `routes.db.test.ts` | Done |
| 2 | #41 | Review diff, commit as the user, push to the viewed branch | `reviewDraft` in `repos/code.ts`, `commitDrafts` in `repos/commit.ts` | "pushes the drafts as one commit with the user as author"; `routes.db.test.ts` | Done |
| 3 | #41 | Create a branch from the current one | `createBranch` in `repos/commit.ts` | "creates it on GitHub with the files of the branch it starts from" | Done |
| 4 | #41 | Import from `.claude`, `.github/agents`, `AGENTS.md`, `agent.yaml`, Cursor rules | `core/src/discovery`, `repos/catalogImport.ts`, `catalog/imports.py` | `discovery.test.ts`, "sends what the default branch defines", `test_catalog_import_db.py` | Done |
| 5 | #41 | Tests cover conflict, commit and import parsing | the test files above | the runs below | Done |

The four criteria of spec #71 were ticked by earlier pull requests; this branch keeps them true. In particular,
conflicting drafts are still flagged and never overwritten.

## Test report

Run on 2026-12-25, on the final code.

| Command (in `v2/`) | Result |
|---|---|
| `npm ci` | pass, 78 s |
| `npm run lint` | pass, 12 s |
| `npm run typecheck` | pass, 21 s |
| `npm test` | pass, 880 tests in 55 files, 12 s |
| `npm run build` | pass, 14 s |
| `npm run db:migrate`, `npm run db:seed` | pass |
| `npm run test:db -- --maxWorkers=2` | pass, 475 tests in 37 files, 113 s |
| `npm run db:generate -w @adlc/api` | pass, no schema change |
| `npm run docs:api:check`, `rbac:check`, `docs:lint` | pass |
| `uv sync --locked`, `ruff check`, `ruff format --check`, `mypy` (in `services/orchestrator`) | pass |
| `pytest` | pass, 446 tests, 86 s |

Where this differs from CI:

- `pytest` ran in a Linux container, because Windows Application Control on the development machine blocks the
  `psycopg` library.
- The database tests ran with two workers. At full parallelism they hit their 30 s timeouts on that machine, also on
  `develop` before this work.
- The link check ran with the `lychee` container: no errors.

New tests:

| File | Proves |
|---|---|
| `apps/api/src/repos/commit.db.test.ts` | Authorization and refresh, commit, conflicts, a moving and a protected branch, branch creation, permissions, clear errors, import after a sync |
| `apps/web/src/server/auth/githubConnect.test.ts` | PKCE and state of the connect flow, and that it never returns to another site |
| `packages/core/src/discovery/discovery.test.ts` | Which files are read and how each convention is parsed |
| `services/orchestrator/tests/test_catalog_import_db.py` | Upsert, kept switches, slug clashes, removal and the workflow exception |

Commits and pushes are tested against a git repository on disk, with GitHub's API faked. Nothing has run against real
GitHub.

## Known limitations and follow-ups

- No user interface until #39.
- Removing the authorization does not revoke the grant at GitHub.
- If the orchestrator is down when a repository is unlinked, its imported entries stay until the project links a
  repository again and syncs.
- A sync succeeds with `catalog: null` when the import fails. The next sync tries again.
- Commit only changes existing text files. It cannot add, delete or rename.
- One run-restart test of the orchestrator and one server start test of the API failed once on timing and passed on
  rerun.
