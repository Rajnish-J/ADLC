# Repository endpoints (GitHub only)

## Overview

The [GitHub provider core](../github-provider-core/README.md) could mirror a repository into the database, but no route
called it. This work puts the provider behind the API: an org admin connects a GitHub owner, a project links one
repository, members browse its branches and files, developers keep drafts and compare them with what is on the branch,
and GitHub can tell the platform about pushes.

- Sub-issue: [#26 [API] Repository endpoints](https://github.com/Rajnish-J/ADLC/issues/26)
- Parent spec: [#71 GitHub repository integration](https://github.com/Rajnish-J/ADLC/issues/71). #41 is still open.
- Branch: [`feat/repository-endpoints`](https://github.com/Rajnish-J/ADLC/tree/d57776febd1087d1895ca7b2df6ac28c035ab7cb), from
  `develop`
- Design: [ADR 0009](../../adr/0009-github-integration.md) and [ADR 0010](../../adr/0010-role-based-access-control.md)

Commit and branch creation are **not** here. They write to GitHub as the person, which needs the person's own token
(ADR 0009), and nothing stores that token yet. They belong to
[#41](https://github.com/Rajnish-J/ADLC/issues/41), and #26's wording on GitHub was changed to say so.

## What was built

### #26 Repository endpoints (`c004088`)

All files are in `v2/apps/api/src/repos/`.

| File | What it does |
|---|---|
| `routes.ts` | The HTTP routes. Permissions are checked in the services, not here |
| `link.ts` | Link, unlink, list, request a sync, load a branch |
| `code.ts` | Folder listing, file text, drafts and draft review |
| `webhooks.ts` | `POST /webhooks/github`, checked by signature |
| `connections.ts` | Adds create (tokens only), list and delete |
| `jobs.ts` | Publishes `repo.changed` when a sync ends |
| `sync.ts` | Locks the branch row while it writes, so a draft save cannot slip in between |

### A fix on top (`262f5c9`)

The `synced` event was published inside the sync's error handling, so a database error while announcing would have
recorded a good sync as failed. The event is now published after the result is saved, and a failure is only logged.

## Files changed

| Area | Files |
|---|---|
| Routes and services | `apps/api/src/repos/{routes,link,code,webhooks,connections,jobs,sync}.ts` |
| API wiring | `apps/api/src/app.ts`, `apps/api/src/server.ts` |
| Contracts | `packages/contracts/src/{repositories,events}.ts`, `docs/api/contracts.md` |
| Settings | `GITHUB_WEBHOOK_SECRET` in `packages/core/src/env.ts`, `services/orchestrator/app/config.py`, `.env.example` |
| Tests | `repos/{routes,webhooks,sync}.db.test.ts`, `tests/apiProject.ts`, `tests/env-cases.json`, `env.test.ts` |
| Access control | [ADR 0010](../../adr/0010-role-based-access-control.md), the webhook's writes |

No migration and no new dependency.

## Architecture and decisions

```mermaid
flowchart LR
  C[Client] --> R[routes.ts]
  G[GitHub] -->|signed webhook| W[webhooks.ts]
  R --> L[link.ts]
  R --> K[code.ts]
  R --> N[connections.ts]
  L --> Q[RepoSyncRunner]
  W --> Q
  W --> N
  Q --> S[runSync]
  S --> D[(Postgres mirror)]
  K --> D
  Q -->|repo.changed| E[EventBus to /api/v1/events]
  L -->|repo.changed| E
```

### Decisions by the author

- **Commit and branch creation move to #41**, as above.
- **The connection route takes fine-grained tokens only.** An installation id is refused with
  `installation_not_supported`: nothing yet proves that the installation belongs to the caller, and accepting one would
  open another owner's private code. The service still creates installation connections for code that has proof.
- **Unlink, connection delete, live events and webhooks** are included, although #26 does not ask for them.
- **Reviewing a draft returns the texts** (base, draft, current), and the client shows the difference. No diff library.

### Other choices

- **Linking needs `repo.manage`** (owner or org admin), as the permission matrix says. That is stricter than #26's
  "developer role for writes", which applies to syncs and drafts (`code.edit`).
- **Webhook pushes use the existing `commit` sync trigger**, so the database enum needed no migration.
- **Opening a branch is not audited**, as before: it would flood the log. Links, manual syncs, drafts and connections
  are. Entries hold the branch and path of a draft, never its text.
- **Branch names travel in the query**, because they can hold slashes.

## How to run and use it

Settings, all optional, in `v2/.env`:

```bash
REPO_CREDENTIAL_KEY=      # needed to save a token: openssl rand -base64 32
GITHUB_APP_ID=            # both or neither
GITHUB_APP_PRIVATE_KEY=
GITHUB_WEBHOOK_SECRET=    # turns on POST /webhooks/github
```

The API host needs `git` on its path. Without a connection, only public repositories can be read.

For webhooks, give the GitHub App a URL that reaches the API (not the web app), content type `application/json`, the
same secret, and the `push` event.

### Endpoints

All but the webhook start with `/api/v1` and need a signed-in caller. `R` stands for `/projects/:key/repository`.

| Method and path | Permission | Answers |
|---|---|---|
| `GET /git-connections` | org admin | connections, never a credential |
| `POST /git-connections` | org admin | 201, the connection |
| `DELETE /git-connections/:id` | org admin | 204 |
| `GET /repositories` | member | linked repositories of projects the caller may see |
| `GET R` | member | the repository, or `null` |
| `POST R` | `repo.manage` | 201; the first sync is queued |
| `DELETE R` | `repo.manage` | 204; the mirror and all drafts are deleted |
| `POST R/sync` | `code.edit` | 202, the queued sync |
| `GET R/syncs` | member | the last 20 syncs |
| `GET R/branches` | member | up to 100 branches, the default first |
| `POST R/branches/index?branch=` | `code.edit` | 202, or 200 `null` when already loaded |
| `GET R/files?branch=&path=` | member | one folder, folders first |
| `GET R/file?branch=&path=` | member | the file; `content` is `null` when it is not stored |
| `GET R/drafts?branch=` | member | the caller's drafts, without text |
| `GET R/draft?branch=&path=` | member | `{ draft, base, current }` |
| `PUT R/drafts` | `code.edit` | the draft; `conflictBlobSha` is set when the file moved |
| `DELETE R/drafts?branch=&path=` | `code.edit` | 204 |
| `POST /webhooks/github` | signature | 204 |

A project the caller may not see answers 404. A viewer gets 403 on every write.

### Example

```bash
API=http://127.0.0.1:4000/api/v1
AUTH="Authorization: Bearer $TOKEN"   # a personal access token of the platform

curl -X POST "$API/projects/ONE/repository" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"url":"https://github.com/octocat/Hello-World"}'

curl "$API/projects/ONE/repository/file?branch=master&path=README" -H "$AUTH"

# baseBlobSha is the blobSha of the file as you read it
curl -X PUT "$API/projects/ONE/repository/drafts" -H "$AUTH" -H 'content-type: application/json' \
  -d '{"branch":"master","path":"README","baseBlobSha":"<sha>","content":"Hello again\n"}'
```

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #26 | Link a repo by URL; list linked repos; trigger sync | `link.ts`, `routes.ts` | `routes.db.test.ts` (linking, sync) | Done |
| 2 | #26 | List branches and files; read a file's text | `code.ts`, `service.ts` | `routes.db.test.ts` (branches, files) | Done |
| 3 | #26 | Save a draft and review a diff | `saveDraft()`, `reviewDraft()` | `routes.db.test.ts` (drafts) | Done |
| 4 | #26 | Reject unsupported providers and Azure Repos input | strict contracts, `url.ts` | "refuses every other provider" | Done |
| 5 | #26 | Developer role for writes; viewers read-only | `assertCan()` in each service | role tests in `routes.db.test.ts` | Done |
| 6 | #26 | Tests cover link, sync, conflict and permission paths | tests below | 458 database tests pass | Done |
| 7 | #26 | Mutations write audit entries with `recordAudit()` | `link.ts`, `code.ts`, `connections.ts` | audit assertions, `auditCoverage.test.ts` | Done |
| 8 | #71 | Conflicting drafts are flagged, not overwritten | `saveDraft()`, `flagDrafts()` | conflict tests, `sync.db.test.ts` | Done |

Row 8 covers saving and syncing. There is no commit yet; #41 has to refuse one while a draft is flagged.

## Test report

Run on 2026-12-25 on Windows 11, with Postgres from `docker-compose.yml` (port 55433, because 5432 was taken).

| Command (in `v2/`) | Result | Time |
|---|---|---|
| `npm run lint` | pass | 10 s |
| `npm run typecheck` | pass | 17 s |
| `npm test` | pass, 856 tests in 53 files | 11 s |
| `npm run build` | pass | 20 s |
| `npm run db:migrate`, `npm run db:seed`, twice each | pass | 13 s |
| `npm run test:db -- --maxWorkers=4` | pass, 458 tests in 36 files | 88 s |
| `npm run db:generate -w @adlc/api` | no schema change | 3 s |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass | 7 s |
| `ruff check`, `ruff format --check`, `mypy`, `pytest` (orchestrator, Linux container) | pass, 441 tests | 117 s |

`npm ci` was not run: no dependency changed. `pytest` runs in a container because Windows blocks the psycopg library.

**Timeouts under load.** With the default number of workers, a few database tests sometimes exceed their time limit on
this machine, different ones each run. One such timeout also happened on `develop` before this work.

**Checked against GitHub.** Linking the public `octocat/Hello-World` through the API synced it and returned its
`README`. This was done with a temporary test, not a running server. No real token, GitHub App or webhook delivery was
used.

### New and changed tests

| Test | What it proves |
|---|---|
| `routes.db.test.ts` | Linking, listing, unlinking, syncing, browsing, drafts, conflicts, connections, roles and audit |
| `webhooks.db.test.ts` | Unsigned calls are refused, a push syncs, an uninstall revokes, no route without a secret |
| `sync.db.test.ts` | A sync keeps its result when its event cannot be published |
| `env-cases.json`, `env.test.ts` | `GITHUB_WEBHOOK_SECRET` is read and reported when missing |

Rerun with `npm test` and `npm run test:db` in `v2/`, and `uv run pytest` in `v2/services/orchestrator`.

## Known limitations and follow-ups

- **Who can read what.** A project owner can link any repository that the organization's token for that owner reaches,
  and every project member can then read it. Scope each token to the repositories meant to be shared.
- Connecting a GitHub App installation needs the setup flow with proof of ownership.
- [#41](https://github.com/Rajnish-J/ADLC/issues/41): user tokens, commit, branch creation, and the import of agents
  and skills.
- The branch list stops at 100.
- Unlinking deletes the drafts.
- Webhooks reach the API of one instance, and so do the live events.
