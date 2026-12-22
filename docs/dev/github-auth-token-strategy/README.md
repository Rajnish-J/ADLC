# GitHub auth and token strategy (research)

## Overview

This research decides how v2 talks to GitHub:

- Which mechanism signs people in with GitHub: an OAuth App, a GitHub App or a fine-grained PAT?
- Which mechanism reads, syncs and commits to repositories?
- Which scopes or permissions, endpoints and token lifetimes apply?
- How are revocation, organization restrictions and several owners handled?
- Where and how are tokens stored?

The answer is one report, which changes no code:
[docs/research/github-auth-and-token-strategy.md](../../research/github-auth-and-token-strategy.md). Its
recommendation is recorded as [ADR 0009](../../adr/0009-github-integration.md) (proposed). Migration `0007` already
built the schema it needs (#8, PR [#85](https://github.com/Rajnish-J/ADLC/pull/85)).

Links:

- Sub-issue: [#49 GitHub auth and token strategy](https://github.com/Rajnish-J/ADLC/issues/49)
- Parent spec: [#74 Research and technical spikes](https://github.com/Rajnish-J/ADLC/issues/74). With
  [#50](https://github.com/Rajnish-J/ADLC/issues/50) (PR [#84](https://github.com/Rajnish-J/ADLC/pull/84)) already
  merged, this completes the spec.
- Unblocks: [#11 GitHub sign-in](https://github.com/Rajnish-J/ADLC/issues/11) and
  [#40 GitHub provider core](https://github.com/Rajnish-J/ADLC/issues/40), and through them specs
  [#66](https://github.com/Rajnish-J/ADLC/issues/66) and [#71](https://github.com/Rajnish-J/ADLC/issues/71).
- Branch: `research/github-auth-token-strategy`

## What was built

### #49 GitHub auth and token strategy (`ae8285f`)

**Recommendation:** register one GitHub App, and use it for both sign-in and repository access. Fine-grained PATs are
only a fallback. Never register an OAuth App, and never accept classic PATs.

| Section | Content |
|---|---|
| Recommendation | One table per use: sign-in, repository read and sync, commits as the user, the PAT fallback. Six reasons, each with a source. |
| The options compared | OAuth App, GitHub App and fine-grained PAT, compared on 10 aspects: access model, read-only code, sign-in, lifetime, identity, org control, several owners, rate limit, webhooks and revocation |
| Exact permissions and scopes | App permissions: Email addresses (read), Metadata (read), Contents (read and write). Registration settings. The OAuth scopes, for comparison only. |
| Endpoints: sign-in (#11) | Authorize and exchange with `state` and PKCE `S256`, `GET /user`, `GET /user/emails`, error codes, callback URL rules |
| Endpoints: repository access (#40, #41) | App JWT, minting installation tokens, cloning with `x-access-token`, refresh, revocation, token check. Writes use the user's token. |
| Installation and webhooks (#40) | Install URL, setup URL, checking `installation_id` against `GET /user/installations`, the four app webhook events and v2's reaction to each, signature checks and delivery handling |
| Token lifetime, refresh and revocation | Installation token 1 h, user token 8 h, refresh token 6 months and single-use, PAT expiry, revocation paths |
| Org restrictions, several owners | How orgs control each mechanism. One `git_connections` row per installation or PAT, so one per owner. |
| Storage and encryption | Where each secret lives. AES-256-GCM with a `v1:` key prefix under `REPO_CREDENTIAL_KEY`. Log redaction. |
| Impact on other tickets | What changes for #11, #40, #41, #26, #14, #9 and #8 |
| Risks and open points | Facts GitHub doesn't document, which the design doesn't rely on, and rules that are changing |
| Sources | docs.github.com pages [A] to [AA], all read 2026-12-22 |

This commit also adds [docs/research/README.md](../../research/README.md), an index of the research reports. It lists the
reports for #49 and #50.

## Files changed

```text
docs/research/github-auth-and-token-strategy.md                  (new, the report)
docs/research/README.md                                          (new, index of research reports)
docs/dev/github-auth-token-strategy/README.md                    (new, this page)
docs/DEVELOPMENT.md                                              (one row)
docs/adr/0009-github-integration.md                              (link to the merged report)
docs/dev/memory-and-repository-schema/README.md                  (link to the merged report; open points updated)
docs/wayfinder/specs/11-research-and-technical-spikes/spec.md    (mirror: criteria and #49 ticked)
docs/wayfinder/specs/11-research-and-technical-spikes/tasks/49-… (mirror: criteria ticked)
docs/wayfinder/specs/…                                           (mirror: five issues now closed on GitHub)
```

No file under `v2/` changes.

## Architecture and decisions

```mermaid
flowchart LR
  U[User] -->|web flow, state + PKCE| GH[GitHub App]
  GH -->|user token 8 h| W[apps/web sign-in]
  W -->|read /user, /user/emails, then drop token| API[apps/api]
  U -->|install on owner, pick repos| GH
  GH -->|setup URL with installation_id| API
  API -->|check GET /user/installations| GH
  API -->|JWT: mint installation token 1 h, memory only| GH
  API -->|refresh token, encrypted| DB[(github_user_tokens)]
  API -->|one row per owner| DB2[(git_connections)]
  GH -->|webhooks: installation, installation_repositories, github_app_authorization| API
```

The deciding facts:

- **An OAuth App can't read private code read-only.** Its only scope for that is `repo`, which is full read and write
  on everything the user can reach. A GitHub App asks for *Contents* and *Metadata* on the repositories the owner picks.
- **New organizations restrict OAuth Apps by default.** GitHub Apps are not subject to those policies. An org owner
  installs the app instead.
- **Expiring user tokens are coming either way.** Apps of both kinds registered from 2027-01-05 get only expiring user
  tokens, so refresh has to be built anyway.
- **Writes use the user's token**, so GitHub enforces the user's own repository rights and branch protection, and
  commits are attributed to the user. There is no fallback to the installation token for writes.
- **The setup URL can't be trusted alone.** GitHub warns that `installation_id` can be spoofed. v2 accepts it only if
  `GET /user/installations`, called with the user's token, lists it. This is why "connect GitHub" authorizes the app
  first and installs it second.
- **"Request user authorization (OAuth) during installation" stays off.** It disables the setup URL and always uses
  the first callback URL.

Decisions the author made while this was built:

- The report existed as an unpushed commit on a branch cut from an older `develop`. It was rebased onto current
  `develop` and refreshed, not rewritten.
- The three facts the first version left unverified were checked against GitHub's docs and added: the install URL, the
  setup URL and the webhook events.
- The links in ADR 0009 and the #8 schema docs that said "on the branch until it merges" are fixed here, in the
  ship-check commit, not in the research commit.
- The GitHub issues #11 and #40 are not edited. Their wording changes are listed as follow-ups below.

## How to run and use it

There is nothing to run. Read the report before starting #11 or #40.

How it answers each acceptance criterion of the tickets it unblocks:

| Ticket | Criterion | Where the report answers it |
|---|---|---|
| #11 | Start and callback routes with state and PKCE | Endpoints → Sign-in: authorize and exchange parameters; PKCE `S256` only |
| #11 | Scopes are `read:user user:email` | Exact permissions: a GitHub App uses no scopes. The criterion becomes "Account → Email addresses: read" (follow-up). |
| #11 | Primary verified email from the API | Endpoints → Sign-in: `GET /user/emails`, the entry that is both `primary` and `verified` |
| #11 | Create or link through the #9 rules | Unchanged: [ADR 0006](../../adr/0006-identity-linking-and-session-model.md). The report keys on the numeric `id`. |
| #11 | Typed errors and rate limits | `state` mismatch, `unverified_user_email`, `bad_refresh_token`; rate limits per token type in the comparison table |
| #40 | Parse `github.com/<owner>/<repo>`, reject other hosts | No research needed. GitHub Enterprise Server is out of scope. |
| #40 | Validate a token before saving; AES-256-GCM | Applies only to the PAT fallback (follow-up). Storage and encryption: `v1:` prefix, `REPO_CREDENTIAL_KEY`. |
| #40 | `ls-remote` and shallow fetch | Repository access: `https://x-access-token:<TOKEN>@github.com/{owner}/{repo}.git` with an installation token |
| #40 | Ignore rules, blob dedupe, sync limits | No research needed |
| #40 | (implied) linking a repository | Installation and webhooks: install URL, setup URL check, `git_connections` row, webhook handling |

New environment variables for #40, already named in ADR 0009: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`,
`GITHUB_APP_SLUG` and `GITHUB_WEBHOOK_SECRET`. `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` become the GitHub App's.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #49 | A short report compares the options with a recommendation | Report: "Recommendation", "The options compared" | Review: 3 mechanisms × 10 aspects, one recommendation with 6 sourced reasons | Done |
| 2 | #49 | The report names exact scopes and API endpoints | Report: "Exact permissions and scopes", "Endpoints" (sign-in, repository access, installation and webhooks) | Review: every permission, scope and endpoint is named with a source | Done |
| 3 | #49 | It unblocks #11 and #40 | Report: "Impact on other tickets", "Installation and webhooks"; the criterion map above | Review: each #11 and #40 criterion maps to a section; no unverified fact is relied on | Done |
| 4 | #49 | Sources are cited | Report: "Sources" [A] to [AA] | Review: every claim carries a source letter; offline link check passes | Done |
| 5 | #74 spec | Compare OAuth App, GitHub App and fine-grained PAT for sign-in and repository access | Report: "The options compared" | Review | Done |
| 6 | #74 spec | Minimal scopes for email versus repo read and write | Report: "Exact permissions and scopes" | Review | Done |
| 7 | #74 spec | Token lifetime, refresh, revocation, org restrictions | Report: "Token lifetime, refresh and revocation", "Org restrictions" | Review | Done |
| 8 | #74 spec | Whether one connection covers several owners | Report: "Does one connection cover several owners?" | Review | Done |
| 9 | #74 spec | Recommend storage and encryption | Report: "Storage and encryption" | Review | Done |
| 10 | #74 spec | LangGraph checkpointing and provider comparison | [#50 report](../../research/50-langgraph-checkpointing-and-providers.md) | Merged in PR #84 | Done |
| 11 | #74 | Both reports cite sources | #49 "Sources"; #50 §7 | Review | Done |
| 12 | #74 | Auth and orchestration tickets can proceed without further research | #49 criterion map above; #50 §6 | Review | Done |
| 13 | #74 | No code changes are made by the research itself | `git diff --stat origin/develop...HEAD` | No file under `v2/` | Done |

13/13 done.

## Test report

This branch changes only Markdown. CI runs on `docs/**` too, so the whole workflow runs on the PR. The local checks
ran on the branch, which is `develop` plus the docs, on Windows with Node 24. The database steps used a throwaway
Postgres (Compose project `adlc49` on port 55449), removed afterwards.

| Command (in `v2/`) | Result | Time |
|---|---|---|
| `npm ci` | pass | – |
| `npm run lint` | pass | 9 s |
| `npm run typecheck` | pass | 18 s |
| `npm test` | pass: 249/249 tests in 18 files | 8 s |
| `npm run build` | pass | 12 s |
| `npm run db:migrate`, `db:seed`, `db:migrate`, `db:seed` | pass, each time | 3 s each |
| `npm run test:db` | pass: 97/97 tests in 9 files | 10 s |
| `npm run db:generate -w @adlc/api`, then `git status apps/api/migrations` | no schema changes, no drift | 2 s |
| `npm run docs:lint` | pass: 0 issues in 13 files | 2 s |
| `npm run docs:api:check` | pass | 1 s |
| lychee `--offline` over the CI globs plus `docs/research/*.md` (Docker) | pass: 107 OK, 0 errors, 190 excluded | 2 s |
| `uv run ruff`, `mypy`, `pytest` (orchestrator) | not run: `uv` is not installed on this machine; no Python changed. CI runs the Python job. | – |

Extra check: `docs/research/` is left out of `docs:lint` on purpose (`.markdownlint-cli2.jsonc`). Linting the two
report files by hand gives only MD052 hits. MD052 reads adjacent citations such as `[A][J]` as reference links, so
these are false positives, and the first version of the report had them too.

No tests were added or changed, because the change is docs only. To rerun: the commands above from `v2/`, with
`DATABASE_URL` pointing at a local Postgres for the database steps.

## Known limitations and follow-ups

- **#11 wording:** change "Scopes are `read:user user:email`" to "GitHub App, Account → Email addresses: read; no
  OAuth scopes".
- **#40 wording:** "validate a token against GitHub before saving" applies only to the PAT fallback.
- **ADR 0009** moves from proposed to accepted when #11 and #40 ship.
- **Not documented by GitHub, so the design avoids relying on them:** `setup_action` on the setup URL; whether the
  install page's `state` reaches the setup URL; automatic retries of failed webhooks; whether `installation_target` is
  delivered without a subscription.
- **Rules change.** These include expiring-only user tokens from 2027-01-05, URL fragments rejected from 2027-02-01,
  and the new installation-token format. Check the sources again when #11 and #40 start.
- **The report is longer than the ticket's "short".** Its "Recommendation" section is the one-page summary.
- GitHub Enterprise Server is not covered.
