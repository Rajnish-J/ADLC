# GitHub provider core

## Overview

A project can have one GitHub repository, mirrored in the database so that the platform can show its code without a
local checkout. The tables ([memory and repository schema](../memory-and-repository-schema/README.md)) existed, but
nothing talked to GitHub. This work adds everything below the HTTP routes: reading a repository address, connecting a
GitHub owner, and copying a repository's branches and files into the database.

- Sub-issue: [#40 GitHub provider core](https://github.com/Rajnish-J/ADLC/issues/40)
- Parent spec: [#71 GitHub repository integration](https://github.com/Rajnish-J/ADLC/issues/71). #26 and #41 are open.
- Branch: [`feat/github-provider-core`](https://github.com/Rajnish-J/ADLC/tree/d6b314f410f30ea740e703e1cb011295f03de2d7), from
  `develop`
- Design: [ADR 0009](../../adr/0009-github-integration.md) and the
  [research note](../../research/github-auth-and-token-strategy.md)

No route calls this yet, except that the API runs syncs already queued in the database when it starts.

## What was built

### #40 GitHub provider core (`2dc87c3`)

All files are in `v2/apps/api/src/repos/`.

| File | What it does |
|---|---|
| `url.ts` | `parseGitHubRepoUrl()` gives `{ owner, name }` for `https://github.com/<owner>/<repo>` and refuses the rest |
| `cipher.ts` | AES-256-GCM with a random IV per value, in a `v1:` envelope |
| `redact.ts` | Removes anything shaped like a GitHub token, an authorization header or a credential in an address |
| `github.ts` | Checks a fine-grained token, reads an installation of the GitHub App, mints its 1-hour tokens |
| `connections.ts` | `createGitConnection()` (org admins) and `repositoryToken()`, the token a repository is read with |
| `git.ts` | The only place that runs `git`, without a shell |
| `ignoreRules.ts` | Which files of a branch are kept, ignored or listed as secret |
| `sync.ts` | `runSync()`: mirrors the branches and files of one repository |
| `jobs.ts` | `RepoSyncRunner`: the queue of syncs, kept in `repo_syncs` |

`v2/apps/api/src/server.ts` creates the runner and `app.ts` starts it with the API and stops it on shutdown.

## Files changed

| Area | Files |
|---|---|
| Provider | the nine modules above, and a comment in `repos/service.ts` |
| Tests | `*.test.ts` and `*.db.test.ts` next to them, `repos/testRepository.ts` (a repository on disk for tests) |
| API wiring | `apps/api/src/app.ts`, `apps/api/src/server.ts` |
| Settings | `packages/core/src/env.ts`, `services/orchestrator/app/config.py`, `.env.example`, `tests/env-cases.json` |
| Contracts | `packages/contracts/src/repositories.ts` (`REPO_MAX_FILES`), `docs/api/contracts.md` |
| Dependencies | `ignore` 7 in `apps/api` |
| Access control | `auth/permissionChecks.test.ts`, [ADR 0010](../../adr/0010-role-based-access-control.md) |

## Architecture and decisions

```mermaid
flowchart LR
  Q[(repo_syncs)] --> R[RepoSyncRunner]
  R --> S[runSync]
  S --> C[repositoryToken]
  C --> A[GitHub API]
  S -->|ls-remote, shallow fetch| G[git, temporary bare repository]
  G --> H[github.com]
  S --> D[(repo_branches, repo_files, repo_blobs, repo_file_drafts)]
```

### Which token reads a repository

The connection the repository names, if it is usable and belongs to the same owner. Otherwise an installation of the
GitHub App for that owner, then a fine-grained token for that owner, and otherwise none, which reads public
repositories. A revoked or expired connection is skipped. When GitHub no longer knows an installation, its connection
is marked revoked.

### What a sync does

1. `ls-remote` lists every branch and its tip.
2. The default branch and every branch someone opened are indexed again if their tip moved.
3. One `fetch --depth=1` into a temporary bare repository, deleted afterwards. Nothing is checked out.
4. Per branch: apply the rules, read only the files the database lacks, write only the rows that changed.
5. Delete text that no stored file and no draft refers to.

### What is stored

| File | Listed | Text stored |
|---|---|---|
| Text in UTF-8, up to 1 MiB | yes | yes |
| Larger than 1 MiB, binary, not UTF-8, symlink, submodule | yes | no |
| Secret by name (`.env`, `*.pem`, `id_rsa`, `.npmrc`, `credentials.json` and similar) | yes | no |
| Ignored by a `.gitignore`, or under `.git/` or `node_modules/` | no | no |

A branch with more than 50,000 files after `.gitignore` fails the sync.

### Decisions

- **Fine-grained tokens and GitHub App installations** are both supported, as ADR 0009 says. Classic tokens are refused.
- **The background runner is part of this work**, so that #26 only has to call `enqueue()`.
- **A fixed limit** of 50,000 files, not a setting.
- **No development fallback key.** Without `REPO_CREDENTIAL_KEY` no token can be saved.
- **Drafts are never deleted by a sync.** A draft whose file or branch is gone gets the all-zero object id as
  `conflictBlobSha`. v1 deleted such drafts.
- **Syncs check no permission**, because they also run without a caller. Whatever queues one for a person checks first
  ([ADR 0010](../../adr/0010-role-based-access-control.md)).
- **The spec says a token may cover one or many owners.** A connection here reaches one owner, as ADR 0009 decides.

## How to run and use it

Both settings are optional. Add them to `v2/.env`:

```bash
# Needed to save a personal access token: openssl rand -base64 32
REPO_CREDENTIAL_KEY=
# The GitHub App. Set both or neither. The key is the PEM in one line, with \n for each new line.
GITHUB_APP_ID=
GITHUB_APP_PRIVATE_KEY=
```

The API host needs `git` on its path. A key that is not 32 bytes of base64, or a private key that is not PEM, stops the
API at startup with a message.

There is no route yet. From code:

```ts
await createGitConnection(deps, caller, { kind: 'pat', name: 'CI', owner: 'acme', token })
await runner.enqueue(repositoryId, 'manual', { requestedById: userId, client: 'web' })
```

`enqueue()` with a `branch` indexes that branch only. A full sync sets the repository's `status` and `lastError`; a
branch sync leaves them.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #40 | Parse `github.com/<owner>/<repo>` URLs; reject other hosts | `url.ts` | `url.test.ts` | Done |
| 2 | #40 | Validate a token before saving; encrypt with AES-256-GCM | `connections.ts`, `github.ts`, `cipher.ts` | `connections.db.test.ts`, `github.test.ts`, `cipher.test.ts` | Done |
| 3 | #40 | `ls-remote` + shallow fetch into a temp bare repo, then delete it | `sync.ts`, `git.ts` | `sync.db.test.ts` (work folder is empty), `git.test.ts` | Done |
| 4 | #40 | Nested `.gitignore`; never store `node_modules/`, `.git/`, secrets or binaries | `ignoreRules.ts`, `sync.ts` | `ignoreRules.test.ts`, `sync.db.test.ts` | Done |
| 5 | #40 | Deduplicate blobs by git SHA across branches | `sync.ts` | `sync.db.test.ts` (shared blob) | Done |
| 6 | #40 | Tests cover parsing, ignore rules, token validation and sync limits | tests above | 856 unit and 430 database tests pass | Done |
| 7 | #71 | Only github.com URLs are accepted | `url.ts`, `GitHubRepoUrlSchema` | `url.test.ts`, `repositories.test.ts` | Done |
| 8 | #71 | Tokens are validated before save and encrypted at rest | `connections.ts`, `cipher.ts` | `connections.db.test.ts` | Done |
| 9 | #71 | No Azure Repos code or fields remain | GitHub is the only `GIT_PROVIDERS` value | `tests/no-azure.test.ts`, search of `v2/` | Done |
| 10 | #71 | Conflicting drafts are flagged, not overwritten | `flagDrafts()` in `sync.ts` | `sync.db.test.ts` | Partial: saving and committing drafts is #41 |

## Test report

Run on 2026-12-25 on Windows 11, with Postgres from `docker-compose.yml`.

| Command (in `v2/`) | Result |
|---|---|
| `npm ci` | pass |
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm test` | pass, 856 tests in 53 files |
| `npm run build` | pass |
| `npm run db:migrate`, `npm run db:seed`, twice each | pass |
| `npm run test:db` | pass, 430 tests in 34 files |
| `npm run db:generate -w @adlc/api` | no schema change |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `ruff check`, `ruff format --check`, `mypy` (orchestrator) | pass |
| `pytest` (orchestrator, Linux container) | 441 pass in the second run; see below |

**Flaky test.** `test_the_gateway_takes_a_run_through_a_restart` failed in the first run (440 of 441) and passed in the
second. It also fails on `develop`, in its full suite. This branch changes no run code. It depends on the order in which
the gateway is told about a run.

`pytest` cannot run directly on this Windows machine: an Application Control policy blocks the psycopg library.

**Checked against GitHub.** `ls-remote` and a shallow fetch of the public `octocat/Hello-World` work, and the token
header is configured for `github.com` and not for other hosts. No real token or GitHub App was used.

### New and changed tests

| Test | What it proves |
|---|---|
| `url.test.ts` | Accepted and refused addresses, including look-alike hosts and credentials in the address |
| `cipher.test.ts` | Round trip, a new IV each time, refusal of another key, changed data and bad keys |
| `redact.test.ts` | Tokens, headers and address credentials are removed from text |
| `ignoreRules.test.ts` | Nested rules, ignored folders, never-kept folders and secret names |
| `git.test.ts` | Listing and reading from a repository, https only, errors without the token, stopping |
| `github.test.ts` | Token checks fail closed; installation tokens are reused until close to expiry |
| `connections.db.test.ts` | Nothing is saved when GitHub rejects; encrypted and audited; which connection is used |
| `sync.db.test.ts` | What is stored, blob sharing and cleanup, limits, draft conflicts, the queue and resuming |
| `env-cases.json`, `env.test.ts` | The two GitHub App settings |
| `permissionChecks.test.ts` | Lists `repos/jobs.ts` and `repos/sync.ts` as exceptions |

Rerun with `npm test` and `npm run test:db` in `v2/`, and `uv run pytest` in `v2/services/orchestrator`.

## Known limitations and follow-ups

For [#26](https://github.com/Rajnish-J/ADLC/issues/26):

- Routes to link, list and sync repositories, and the permission check before `enqueue()`.
- The GitHub App setup URL and webhooks, with `GITHUB_APP_SLUG` and `GITHUB_WEBHOOK_SECRET`.
- Proof that an installation belongs to the person connecting it. `createGitConnection()` only checks that it exists.
- Live events for syncs.

For [#41](https://github.com/Rajnish-J/ADLC/issues/41):

- User refresh tokens, commits and branch creation, and the import of agents and skills.
- Check a draft against the branch when it is saved and committed. A sync flags drafts only when the tip has moved.

Other limits:

- GitHub does not say which owner a fine-grained token was made for. A wrong owner shows at the first sync.
- Secrets are recognised by file name, not by content.
- The runner assumes one API instance: at startup it restarts every sync marked as running.
- Fix the flaky run test named above.
