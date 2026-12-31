# GitHub OAuth sign-in

## Overview

People can now start and finish a sign-in with GitHub. The web app runs the flow, reads the account's primary verified
email from GitHub, and asks the API which user that is. The API applies the rules of
[ADR 0006](../../adr/0006-identity-linking-and-session-model.md), the same ones Google sign-in uses.

- Spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66)
- Sub-issue: [#11 GitHub OAuth sign-in](https://github.com/Rajnish-J/ADLC/issues/11)
- Branch: [`feat/github-oauth-sign-in`](https://github.com/Rajnish-J/ADLC/tree/dfa3c6d5796aa841270237f3423dfca3bfb32de0)
- Earlier work this builds on: [Google OAuth sign-in](../google-oauth-sign-in/README.md)

**A successful sign-in does not keep the browser signed in yet.** Sessions come with
[#12](https://github.com/Rajnish-J/ADLC/issues/12).

## What was built

### #11 GitHub OAuth sign-in (`b5c28c1`)

- `GET /api/auth/github/start` and `GET /api/auth/github/callback` in the web app, with `state` and PKCE `S256`.
- The authorize request carries no `scope`: sign-in uses a GitHub App
  ([ADR 0009](../../adr/0009-github-integration.md)), and the app's permissions decide what the token can read.
- The callback exchanges the code, then reads `GET /user` and `GET /user/emails`. The email used is the entry that is
  both `primary` and `verified`. The email on the profile is never used, so a private one makes no difference.
- The account is identified by its numeric `id`. A `login` can be renamed and then taken by someone else.
- A new error code, `provider_rate_limited` (HTTP 429), with `Retry-After` when GitHub says how long to wait.
- The steps Google and GitHub share moved into `oauthFlow.ts`.
- The flow cookie records its provider, so a flow started with one provider cannot finish at the other's callback.

## Files changed

| Area | Files |
| --- | --- |
| GitHub flow | `v2/apps/web/src/server/auth/github.ts`, `v2/apps/web/src/app/api/auth/github/{start,callback}/route.ts` |
| Shared flow | `v2/apps/web/src/server/auth/oauthFlow.ts` (new), `google.ts`, `flowCookie.ts`, `signInError.ts` |
| Contract | `v2/packages/contracts/src/auth.ts`, `docs/api/contracts.md` (generated) |
| Tests | `github.test.ts` (new), `v2/apps/api/src/auth/signIn.db.test.ts`, `v2/packages/contracts/src/auth.test.ts` |
| Config notes | `v2/.env.example` |
| Plan mirror | `docs/wayfinder/specs/03-authentication-and-identity/` |

No database migration, no new environment variable and no new dependency.

## Architecture and decisions

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Web app
  participant G as GitHub
  participant A as API
  B->>W: GET /api/auth/github/start
  W-->>B: 302 to GitHub, flow cookie (state, PKCE verifier, return path)
  B->>G: Authorize
  G-->>B: 302 to the callback with code and state
  B->>W: GET /api/auth/github/callback
  W->>W: Check cookie, provider and state
  W->>G: Exchange code with the PKCE verifier
  G-->>W: User access token
  W->>G: GET /user and /user/emails
  W->>A: POST /internal/auth/sign-in (60 s EdDSA token)
  A-->>W: userId and outcome, or a refusal
  W-->>B: 302 to the return path, flow cookie cleared
```

The GitHub token is used for those two reads and dropped. It is not stored, logged or sent to the browser.

Decisions made with the author:

| Decision | Choice | Rejected |
| --- | --- | --- |
| Scopes | GitHub App, no `scope`; the criterion on #11 was reworded | Sending `read:user user:email`, which a GitHub App ignores |
| Rate limits | New code `provider_rate_limited` (429) | Reusing `provider_error` (502) |
| "Creates or links" | Done: sign-in applies every ADR 0006 rule | Holding #11 open until linking from Settings exists |

Implementation choices:

- **PKCE:** arctic's `GitHub` class has no PKCE, so the authorization URL comes from its generic `OAuth2Client`.
- **Token exchange:** done with `fetch`, not arctic. Arctic drops the response headers, which are needed to tell a
  `403` rate limit from another refusal. This is a small departure from ADR 0006, which names arctic for the flows.
- **GitHub errors:** a bad code is answered with status `200` and an `error` field, so only the presence of
  `access_token` counts as success.
- **Linking:** GitHub is never authoritative for an address, so a GitHub sign-in never links to an existing account.
  It is refused with `account_exists`. A Google sign-in can still link to a user who signed up with GitHub.

## How to run and use it

1. Register a **GitHub App** (not an OAuth App) with the callback URL `<WEB_URL>/api/auth/github/callback` and the
   account permission **Email addresses: read-only**.
2. In `v2/.env`, set `AUTH_MODE=oauth`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `AUTH_SIGNING_KEY` and
   `AUTH_JWKS` (print a key pair with `node scripts/auth-keys.mjs`).
3. Allow your email domain or add an invitation, as described in the
   [Google sign-in notes](../google-oauth-sign-in/README.md).
4. Run `npm run db:up`, `npm run db:migrate`, `npm run dev:api` and `npm run dev:web` in `v2/`.
5. Open `http://localhost:3000/api/auth/github/start?returnTo=/`.

Errors come back as `{ "error": "<code>", "message": "<text>" }`:

| Code | Status | When |
| --- | --- | --- |
| `consent_denied` | 403 | The person cancelled at GitHub |
| `state_invalid` | 400 | Wrong `state`, or a flow started with another provider |
| `state_expired` | 400 | No flow cookie, or older than 10 minutes |
| `email_unverified` | 403 | No primary verified address, or a `users.noreply.github.com` one |
| `signup_not_allowed` | 403 | Domain not allowed and no invitation |
| `account_exists` | 409 | The address belongs to an existing account |
| `provider_error` | 502 | GitHub refused, did not answer or sent something unexpected |
| `provider_rate_limited` | 429 | GitHub is limiting requests |
| `sign_in_failed` | 502 | The API did not answer or failed |
| `not_configured` | 503 | GitHub sign-in is not set up |

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #11 | Start and callback routes with state + PKCE | `app/api/auth/github/`, `oauthFlow.ts` | `github.test.ts`: start URL, code exchange, wrong state | Done |
| 2 | #11 | GitHub App, no OAuth scopes | `github.ts` `authorizationUrl` | `github.test.ts`: no `scope` parameter | Done |
| 3 | #11 | Primary verified email from the GitHub API | `github.ts` `verify` | `github.test.ts`: private profile email, three refusals | Done |
| 4 | #11 | Creates or links a user by the #9 rules | `github.ts`, `apps/api/src/auth/signIn.ts` | `signIn.db.test.ts`: first GitHub sign-in, never auto-links | Done |
| 5 | #11 | Typed errors and rate limits | `github.ts` `ask`, `rateLimit` | `github.test.ts`: provider errors, four rate limits | Done |
| 6 | #11 | Tests for first sign-in, private email, failures | `github.test.ts` | 23 test files passed | Done |
| 7 | #66 | Both providers sign in end to end | Both flows exist | No live run, and no session before #12 | Open |
| 8 | #66 | Sessions survive navigation and expire safely | Not built (#12) | None | Open |
| 9 | #66 | RBAC enforced in services | Not built (#15) | None | Open |
| 10 | #66 | Auth and admin actions in the audit log | Sign-up and linking only | Rest waits for #16 | Open |
| 11 | #66 | No Microsoft, Entra or Azure auth code | None in `v2/` | `.claude/scripts/devops/devops-auth.ts` remains | Open |

## Test report

Run on 2026-12-23 in `v2/`, with `DATABASE_URL` taken from `.env.example`.

| Command | Result | Time |
| --- | --- | --- |
| `npm ci` | Pass | 29 s |
| `npm run lint` | Pass | 5 s |
| `npm run typecheck` | Pass | 11 s |
| `npm test` | Pass: 23 files, 328 tests, 1 skipped (Windows only) | 5 s |
| `npm run build` | Pass, both GitHub routes listed | 7 s |
| `npm run db:migrate` and `db:seed`, twice | Pass | 6 s |
| `npm run test:db` | Pass: 10 files, 119 tests | 12 s |
| `npm run db:generate -w @adlc/api` | Pass, no new migration | 1 s |
| `npm run docs:lint` | Pass | 1 s |
| `npm run docs:api:check` | Pass | 1 s |
| `uv sync --locked`, `ruff check`, `ruff format --check`, `mypy` | Pass | 1 s |
| `uv run pytest` | Pass: 30 tests | 1 s |

The CI link check (`lychee`) was not run locally, because the tool is not installed. CI runs it on the pull request.

The dev server was also started with dummy credentials: the start route answered `302` to GitHub with PKCE and no
scope, and a callback without a cookie answered `state_expired`. No sign-in against the real GitHub has been run.

New and changed tests:

- `github.test.ts`: the whole web flow with GitHub and the API stubbed, including failures, rate limits and a check
  that no secret or token reaches the browser or the log.
- `signIn.db.test.ts`: a first GitHub sign-in creates a user, and the next one is recognised by the account id.
- `auth.test.ts`: a rate limit is answered with 429.

Rerun with `npm test` and `npm run db:up && npm run test:db`.

## Known limitations and follow-ups

- **Live test:** needs a registered GitHub App. Do it before ticking "Both providers sign in end to end" on #66.
- **No session:** comes with #12.
- **Linking from Settings:** ADR 0006 describes it, but no issue clearly tracks it. Until it exists, a person with a
  Google-created account cannot add GitHub.
- **Azure DevOps tooling:** `.claude/scripts/devops/` still authenticates to Azure DevOps. Decide whether to remove it
  before closing the Azure criterion on #66.
- **ADR 0009:** stays "proposed" until [#40](https://github.com/Rajnish-J/ADLC/issues/40) also ships.
- **Flow cookie:** a sign-in in progress during the deploy of this change has to start again.
