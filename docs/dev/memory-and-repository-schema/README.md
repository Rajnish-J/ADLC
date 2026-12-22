# Memory and repository schema

## Overview

This adds the database tables and shared contracts for team memory, which is searchable by meaning or by keyword, and for
the GitHub repository mirror: connections, repositories, branches, files, drafts and syncs. It completes spec #65, so the
whole v2 data model now exists.

- Sub-issue: [#8 Memory, embeddings and repository mirror schema](https://github.com/Rajnish-J/ADLC/issues/8)
- Parent spec: [#65 Data model and shared contracts](https://github.com/Rajnish-J/ADLC/issues/65). #6, #7 and #51 are
  done; see [Identity schema and contracts](../identity-schema-and-contracts/README.md),
  [Catalog and runs schema](../catalog-and-runs-schema/README.md) and
  [Stories and boards schema](../stories-and-boards-schema/README.md). With #8, every sub-issue and every criterion of
  #65 is done.
- Branch: `feat/memory-and-repository-schema`, [PR #85](https://github.com/Rajnish-J/ADLC/pull/85)

No endpoint or screen uses these tables yet:

- #18 and #22 add memory search and the memory endpoints.
- #40, #26 and #41 add the GitHub provider, the repository endpoints and editing.

## What was built

### #8 Memory, embeddings and repository mirror schema (`991af30`)

**New tables**

| Table | Holds |
|---|---|
| `memory_items` | What a team and its agents learn about a story or project: scope, kind, status, source, title, content, tags, file references, a pgvector `embedding` and a generated `tsvector` for keyword search |
| `git_connections` | How an organization reaches a GitHub owner (reshaped by `48a3da0`, below) |
| `project_repositories` | The GitHub repository of a project; at most one per project |
| `repo_branches` | Every branch on GitHub. Only branches someone opened have files (`indexed_sha`) |
| `repo_blobs` | The text of stored files, keyed by git blob SHA and shared by every branch that has the file |
| `repo_files` | The tree of an indexed branch: one row per file and per folder, with path, folder, mode, blob SHA, size and status |
| `repo_file_drafts` | One person's edit of one file on one branch, with the base blob and the blob it conflicts with |
| `repo_syncs` | The sync queue and its history |

**Migrations:**
- `0005_pgvector.sql` turns on the `vector` extension.
- `0006_memory_and_repositories.sql` adds the tables.

**Contracts** in `v2/packages/contracts/src/`:
- `memory.ts` has the memory enums, `EMBEDDING_DIMENSIONS`, the DTOs and the create and update inputs.
- `repositories.ts` has the repository enums, the validators for GitHub URLs, branch names, paths and SHAs, the DTOs, and
  the link and draft inputs.

The database enums are built from these lists. No DTO carries a vector, search terms or ciphertext.

### #8 GitHub App installations and user tokens (`48a3da0`)

The [#49 research](https://github.com/Rajnish-J/ADLC/issues/49) recommends one GitHub App for sign-in and repository
access, with fine-grained PATs only as a fallback. The report is `docs/research/github-auth-and-token-strategy.md` on
`research/github-auth-token-strategy`. This commit fits the schema to that before anything writes to it:

- **`git_connections.kind`** is `app_installation` or `pat`.
  - An installation stores `installation_id`, `account_type` and `repository_selection`, and **no secret**: its tokens
    last an hour and are minted when needed.
  - A PAT row must hold the `v1:` ciphertext and hint, and nothing from an installation.
  - Two check constraints enforce this. An installation can be linked only once per organization.
- **`owner` is required**, because a fine-grained PAT reaches one owner only.
- **New columns:** `expires_at` for PAT expiry and `revoked_at` for an uninstalled app or a deleted token.
- **New table `github_user_tokens`** holds one encrypted GitHub App refresh token per user, so #41 can commit as the
  user. Access tokens are never stored.
- **Contracts:**
  - `GIT_CONNECTION_KINDS`, `GITHUB_ACCOUNT_TYPES` and `GITHUB_REPOSITORY_SELECTIONS`.
  - `CreateGitConnectionInputSchema` is now a union on `kind`.
  - `GitHubAuthorizationSchema` describes a user's authorization and has no token field.
- **Migration** `0007_github_app_connections.sql`.

### Also on this branch: Windows fix for `with-env` (`5d11fe2`, refs #3)

`scripts/with-env.mjs` used to start commands through cmd.exe without quoting their arguments. An argument with a space,
quote or `&` arrived split, so `tests/with-env.test.ts` failed on Windows. Each argument is now quoted and escaped for
cmd.exe, and other platforms are unchanged. It's included here at the author's request; it doesn't belong to #8.

## Files changed

From `git diff --stat origin/develop...HEAD`:

| Area | Files |
|---|---|
| Contracts | `memory.ts` (new), `repositories.ts` (new), `index.ts` |
| Database | `schema.ts`; migrations `0005_pgvector.sql`, `0006_memory_and_repositories.sql`, `0007_github_app_connections.sql` and their snapshots |
| Config and docs | `.env.example` (embedding size note), `services/orchestrator/SCHEMA.md` (new tables, the pgvector and tsvector types, the embedding size) |
| Scripts | `scripts/with-env.mjs` |
| Tests | See the test report below |

No package was added. Migration `0007` changes `git_connections`, a table that #8 itself added and nothing writes to yet.

## Architecture and decisions

```mermaid
erDiagram
  organizations ||--o{ git_connections : has
  projects ||--o| project_repositories : "has at most one"
  git_connections |o--o{ project_repositories : "is used by"
  project_repositories ||--o{ repo_branches : ""
  project_repositories ||--o{ repo_blobs : ""
  repo_branches ||--o{ repo_files : ""
  repo_blobs |o--o{ repo_files : "text of"
  project_repositories ||--o{ repo_file_drafts : ""
  project_repositories ||--o{ repo_syncs : ""
  users ||--o| github_user_tokens : ""
  users ||--o{ repo_file_drafts : writes
  projects ||--o{ memory_items : has
  stories |o--o{ memory_items : "is about"
  runs |o--o{ memory_items : "captured by"
```

**What a deletion does**

| Deleted | Effect |
|---|---|
| Organization | Its connections go too |
| Connection | Repositories stay, without a connection |
| Project | Its repository, the whole mirror and its memory go too |
| Branch | Its files go; blobs that other branches share stay |
| User | Their drafts and GitHub refresh token go. Repositories, syncs and memory items stay, without that person |
| Story or run | Memory items stay, without the link |

| Decision | Choice | Why |
|---|---|---|
| Embedding size | `EMBEDDING_DIMENSIONS = 1536` in contracts. The column, a contract test and a DB test all use it | One number to change. A change needs a migration and a new embedding of every item (see `SCHEMA.md`) |
| Search without an embedding model | A generated `tsvector` with a GIN index next to the HNSW cosine index | Memory search works before AI is configured |
| File text | Stored once per blob SHA in `repo_blobs` | Branches share most files |
| Files that aren't stored | Listed in `repo_files` with size and a status (`binary`, `too_large`, `non_utf8`, `secret`, `submodule`, `symlink`); no blob | The tree is complete, but binaries and secrets never reach the database |
| Folders | A row per folder, with an index on `(branch_id, dir)` | Listing a folder is one indexed query |
| Draft conflicts | `conflict_blob_sha` holds the blob the branch moved on to; it can't equal the base | A commit is refused while it's set (#41) |
| Token storage | Only a `v1:` AES-256-GCM envelope; checks refuse anything else; no plain column | A bug can't store a token in plain text |
| GitHub access (from #49) | One GitHub App for installations and user tokens; fine-grained PAT as fallback | Fine-grained, short-lived tokens; no secret stored for installations; org app policies don't block it |
| Provider | `git_provider` enum holds only `github` | v2 is GitHub only (map #1) |

## How to run and use it

To update an existing local database, run this in `v2/`:

```bash
npm install
npm run db:migrate
```

The model in `AI_EMBEDDING_MODEL` must return 1536-dimension vectors. `.env.example` says so.

```ts
import { CreateGitConnectionInputSchema, EMBEDDING_DIMENSIONS, GitHubRepoUrlSchema } from '@adlc/contracts'

GitHubRepoUrlSchema.parse('https://github.com/octocat/hello-world') // ok; other hosts are refused
CreateGitConnectionInputSchema.parse({ kind: 'app_installation', installationId: 42 })
CreateGitConnectionInputSchema.parse({ kind: 'pat', name: 'Ops', owner: 'octo-org', token: 'github_pat_…' })
```

**When you write these tables:**
- **#40, connections:** encrypt with AES-256-GCM and `REPO_CREDENTIAL_KEY`, and prefix the result with `v1:`. Mint
  installation tokens on demand and keep them in memory only.
- **#41, user tokens:** each refresh replaces both tokens, so write the new refresh token in the same transaction.
- **#18, embeddings:** set `embedding`, `embedding_model`, `embedding_hash` and `embedded_at` together; a check refuses a
  partial set.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #8 | Tables `memory_items` (scope, kind, status, source, embedding), `project_repositories`, `repo_branches`, `repo_blobs`, `repo_files`, `repo_file_drafts`, `repo_syncs`, `git_connections` | `schema.ts`; migrations `0005`, `0006`, `0007` | `migrate.db.test.ts`: exact table list; `memory.db.test.ts`; `repositories.db.test.ts` | Done |
| 2 | #8 | `git_connections.provider` is `github` only; tokens are encrypted at rest | `git_provider` enum; checks `git_connections_credential_encrypted`, `github_user_tokens_refresh_token_encrypted`; no plain column | `repositories.db.test.ts`: "refuse any provider but GitHub", "store only encrypted tokens", "store only ciphertext"; `repositories.test.ts`: DTOs never carry a token | Done (the encryption code itself is #40) |
| 3 | #8 | File rows store blob SHA, path, size and text; binaries are listed but not stored | `repo_files`, `repo_blobs`, `repo_files_only_files_have_blob` | `repositories.db.test.ts`: "list a binary file with its size but store no content", "share one blob between branches" | Done |
| 4 | #8 | Drafts track the base blob SHA and conflict state | `repo_file_drafts.base_blob_sha`, `conflict_blob_sha`, `repo_file_drafts_conflict_differs` | `repositories.db.test.ts`: "keep one draft per person…against its base blob", "record the blob the branch moved on to as a conflict" | Done |
| 5 | #8 | pgvector dimension is configurable and documented | `EMBEDDING_DIMENSIONS` in `memory.ts`; `SCHEMA.md` "Embedding dimension"; `.env.example` | `migrate.db.test.ts`: column is `vector(EMBEDDING_DIMENSIONS)`; `memory.test.ts`; `memory.db.test.ts`: a wrong size is refused | Done |
| 6 | #8 | Contracts export memory and repo DTOs; tests cover enums and indexes | `memory.ts`, `repositories.ts`, `index.ts` | `memory.test.ts`, `repositories.test.ts` (value lists); `migrate.db.test.ts` (enums, indexes); `contracts.db.test.ts` (rows parse as DTOs) | Done |
| 7 | #65 | All schemas migrate from empty to current | Migrations `0000` to `0007` | `migrate.db.test.ts` on an empty database, "are safe to run again"; CI-style migrate and seed twice | Done |
| 8 | #65 | `packages/contracts` is the only source of DTOs and enums | `schema.ts` builds every `pgEnum` from the contract lists | `migrate.db.test.ts`: exact enum values; `contracts.db.test.ts`: rows of every table parse as their DTOs | Done |
| 9 | #65 | The Python parity table is documented and tested | `services/orchestrator/SCHEMA.md` | `schema.test.ts`: every table is listed, and no others | Done (the Python mirrors themselves come with #27) |
| 10 | #65 | Indexes cover board, my-stories and repository queries | `stories_project_id_status_rank_idx`, `stories_assignee_id_status_idx`, `repo_files_branch_id_dir_idx`, `repo_syncs_open_idx` and more | `migrate.db.test.ts`: "index boards, assigned stories…", "index memory search and the repository mirror"; `memory.db.test.ts`: the HNSW index is used | Done |

## Test report

Run on 2026-12-22 at `48a3da0` on Windows 11 with Node 24.18.0. The database was a fresh `pgvector/pgvector:0.8.0-pg16`,
the image CI uses. Each command is the same as in `ci.yml`.

| Command | Result | Time |
|---|---|---|
| `npm run lint` | Pass | 6 s |
| `npm run typecheck` | Pass | 14 s |
| `npm test` | 224 of 224 pass (17 files) | 5 s |
| `npm run build` | Pass | 17 s |
| `npm run db:migrate` and `db:seed`, twice each | Pass | 26 s |
| `npm run test:db` | 97 of 97 pass (9 files) | 31 s |
| `npm run db:generate -w @adlc/api` | Pass; nothing left to generate | 3 s |
| `uv sync --locked`, `ruff check`, `ruff format --check` | Pass | 2 s |
| `uv run mypy` | Not run to completion on this machine: Windows Application Control blocked mypy's compiled DLL. It passes on `develop` in a fresh environment, and this branch changes no Python file | — |
| `uv run pytest` | 11 of 12 pass. `test_missing_settings_stop_the_service_with_a_message` fails the same way on unmodified `develop` (Windows socket error 10106 in a subprocess); this branch changes no Python file | 4 s |

GitHub's Ubuntu CI runs the Python job on the PR.

| Test file in `v2/` | What it proves |
|---|---|
| `packages/contracts/src/memory.test.ts` (new) | Memory value lists, the embedding size, create and update inputs, file references, no vector in the DTO |
| `packages/contracts/src/repositories.test.ts` (new) | Repository value lists, GitHub URLs, branch names, paths and SHAs, draft size, both kinds of connection input, no token or ciphertext in any DTO |
| `apps/api/src/db/memory.db.test.ts` (new) | Defaults, cosine search, the HNSW and GIN indexes, the vector size, complete embeddings, deduplicated capture, deletion rules |
| `apps/api/src/db/repositories.db.test.ts` (new) | GitHub only, ciphertext only, installation and PAT field rules, one installation per org, refresh tokens per user, binaries not stored, shared blobs, drafts and conflicts, the sync queue, deletion rules |
| `apps/api/src/db/contracts.db.test.ts` (extended) | Rows of every new table, both connection kinds and a user authorization parse as their DTOs |
| `apps/api/src/db/migrate.db.test.ts` (extended) | The new tables, enums, indexes and the pgvector column |
| `tests/with-env.test.ts` (extended) | Spaces, quotes and shell characters reach the program unchanged |

To rerun them: `npm test`, and `npm run test:db` with the database running (`npm run db:up`, and `DATABASE_URL` from
`v2/.env`).

## Known limitations and follow-ups

- **No endpoints yet.**
  - Memory: #18 and #22.
  - Repositories: #40, #26 and #41.
- **Tokens are encrypted by #40.** The schema only refuses plain text.
- **#11 needs an edit.** It still says "Scopes are `read:user user:email`". Per #49 it should use the GitHub App's
  *Email addresses: read* permission instead.
- **#40 still needs to check two details:** the GitHub App install URL and the webhook events. The #49 report lists both
  as open.
- **The #49 report isn't merged yet.** It's on `research/github-auth-token-strategy`.
- **Changing the embedding size** needs a migration and a new embedding of every item.
