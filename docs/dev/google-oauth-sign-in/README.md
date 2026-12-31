# Google OAuth sign-in

## Overview

People can sign in with Google. The web app runs the OAuth flow, checks what Google says, and asks the API which
platform user that is. The API finds, links or creates the user by the rules in
[ADR 0006](../../adr/0006-identity-linking-and-session-model.md).

**The browser is not kept signed in yet.** A successful sign-in redirects back to the app without a session.
Sessions are [#12](https://github.com/Rajnish-J/ADLC/issues/12).

- Sub-issue: [#10 Google OAuth sign-in](https://github.com/Rajnish-J/ADLC/issues/10)
- Parent spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66). This work covers
  **only #10**.
- Branch: [`feat/google-oauth-sign-in`](https://github.com/Rajnish-J/ADLC/tree/c85cefef405c8b622e4a74b399688d9ab53bab61)

## What was built

### #10 Google OAuth sign-in (`1407529`)

**Web app (`v2/apps/web/src`)**

- `GET /api/auth/google/start` creates a random `state` and a PKCE `S256` verifier, stores them with the return path
  in a 10-minute HttpOnly, SameSite=Lax cookie, and redirects to Google with the scopes `openid email profile`.
- `GET /api/auth/google/callback` clears that cookie whatever happens, checks age and `state`, exchanges the code,
  verifies the ID token (signature, issuer, audience, expiry), and calls the API.
- The cookie is `__Host-adlc_oauth` with `Secure`. Both are dropped only for `http://localhost` or `127.0.0.1` outside
  production.
- The redirect URI comes from `WEB_URL`, never from request headers. The return path must be a path in this app.

**API (`v2/apps/api/src/auth`)**

- `POST /internal/auth/sign-in` accepts only a token signed by the web app: `EdDSA`, a known `kid`,
  `typ: adlc+jwt`, `aud: adlc-api-auth`, at most 60 seconds long.
- `signIn.ts` applies the linking rules in one transaction, with a lock on the email and one retry on a unique
  conflict.

**Database (migration `0008_sign_up_rules`)**

Adds `organization_email_domains`, `invitations` and `users.deleted_at`, and allows one identity per provider for each
user. ADR 0006 needs these before anyone can sign up, and no issue covered them.

**Contracts and settings**

`packages/contracts/src/auth.ts` holds the request, result, error codes and email normalization.
`AUTH_SIGNING_KEY` (web) and `AUTH_JWKS` (API) are read by their own loaders in `packages/core`, so the existing
settings and the orchestrator's validator are unchanged.

## Files changed

| Area | Files (under `v2/`) |
|---|---|
| Web | `apps/web/src/app/api/auth/google/*/route.ts`, `apps/web/src/server/auth/*`, `apps/web/src/startup.ts` |
| API | `apps/api/src/auth/*`, `app.ts`, `server.ts`, `db/client.ts`, `db/schema.ts`, migration 0008 |
| Shared | `packages/contracts/src/auth.ts`, `index.ts`, `packages/core/src/env.ts` |
| Tooling | `scripts/auth-keys.mjs`, `.env.example`, `tsconfig.json`, `apps/web/tsconfig.json`, `package-lock.json` |
| Docs | `services/orchestrator/SCHEMA.md`, `docs/api/contracts.md` (generated) |

The implementation commit touches 37 files (+6646 / −13). Most of it is the generated migration snapshot.

New dependencies: `arctic`, `jose`, `server-only` and `zod` in the web app, and `jose` in the API.

## Architecture and decisions

```mermaid
sequenceDiagram
  participant B as Browser
  participant W as Web app
  participant G as Google
  participant A as API
  B->>W: GET /api/auth/google/start
  W-->>B: flow cookie, redirect to Google
  B->>G: consent
  G-->>B: redirect with code and state
  B->>W: GET /api/auth/google/callback
  W->>G: code and PKCE verifier
  G-->>W: ID token
  W->>A: POST /internal/auth/sign-in (signed token, verified claims)
  A-->>W: userId and outcome
  W-->>B: redirect to the return path
```

How the API decides:

1. A known Google account returns its user. It never moves to another user, and `users.email` does not change.
2. An email that belongs to a user links only when Google runs that mailbox (`@gmail.com`, or a matching Workspace
   domain) **and** an identity of that user reports the same address. Otherwise the answer is `account_exists`.
3. A new person needs a pending invitation or an allowed email domain. Otherwise `signup_not_allowed`.

| Decision (by the author) | Chosen | Rejected |
|---|---|---|
| Sign-up tables | Build them in #10 | Allowed domains only; a separate issue first |
| Overlap with #12 | The internal token only | A basic session too; doing #12 first |

## How to run and use it

1. From `v2/`, run `node scripts/auth-keys.mjs` and put both lines in `v2/.env`.
2. Set `AUTH_MODE=oauth`, `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. In Google, register the redirect URI
   `http://localhost:3000/api/auth/google/callback`.
3. Run `npm run db:migrate` and `npm run db:seed`.
4. Allow your domain, or nobody can sign up:

   ```sql
   insert into organization_email_domains (domain, org_id)
   select 'example.com', id from organizations where slug = 'demo';
   ```

5. Run `npm run dev:api` and `npm run dev:web`, then open `http://localhost:3000/api/auth/google/start`.

Without keys or Google settings the services still start, and the routes answer `not_configured`.

| Error | Status | When |
|---|---|---|
| `consent_denied` | 403 | The person cancelled at Google |
| `state_expired` | 400 | No flow cookie, or older than 10 minutes |
| `state_invalid` | 400 | `state` does not match |
| `email_unverified` | 403 | Google has not verified the address |
| `signup_not_allowed` | 403 | No invitation or allowed domain, or the account is deleted |
| `account_exists` | 409 | The email belongs to a user who cannot be linked |
| `provider_error` | 502 | Code exchange or ID token check failed |
| `sign_in_failed` | 502 | The API did not answer as expected |
| `not_configured` | 503 | Google sign-in is off |

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #10 | Start sets state and PKCE, then redirects | `server/auth/google.ts` `startGoogleSignIn`, `flowCookie.ts` | `google.test.ts`; live run | Done |
| 2 | #10 | Callback validates state, exchanges the code, verifies the ID token | `finishGoogleSignIn`, `verifyCode` | `google.test.ts`: state, issuer, audience, expiry, signature | Done |
| 3 | #10 | A verified email creates or links by the #9 rules | `apps/api/src/auth/signIn.ts` | `signIn.db.test.ts` | Done |
| 4 | #10 | Denied consent, expired state, unverified email give typed errors | `contracts/src/auth.ts`, `google.ts` | `google.test.ts`; live run for denied consent | Done |
| 5 | #10 | No client secret or token reaches the browser | `google.ts`, `apiClient.ts` (`server-only`) | `google.test.ts`, the secrets test | Done |
| 6 | #10 | Mocked provider; first sign-in, returning user, failures | — | `google.test.ts` (flow and failures), `signIn.db.test.ts` (first and returning) | Done |
| 7 | #66 | Both providers sign in end to end | Google only, without a session | — | Open (#11, #12) |
| 8 | #66 | Sessions survive navigation and expire safely | — | — | Open (#12) |
| 9 | #66 | RBAC is enforced in services | — | — | Open (#15) |
| 10 | #66 | Auth and admin actions are audited | Sign-up and linking write entries | `signIn.db.test.ts` | Open (#16) |
| 11 | #66 | No Microsoft, Entra or Azure auth code | None added | — | Open until the spec closes |

## Test report

Run on the branch at `1407529`, on Linux with `pgvector/pgvector:0.8.0-pg16`.

| Command (from `v2/`) | Result |
|---|---|
| `npm run lint` (ESLint and Prettier, run separately) | pass |
| `npm run typecheck` | pass |
| `npm test` | **301 passed**, 1 skipped (skipped before this work), 22 files |
| `npm run test:db` | **118 passed**, 10 files |
| `npm run build` | pass |
| `db:migrate` + `db:seed`, twice, on an empty database | pass |
| `db:generate` | no change |
| `npm run docs:api:check`, `npm run docs:lint` | pass |
| `uv sync --locked`, ruff, ruff format, mypy (orchestrator) | pass |
| `uv run pytest` | **30 passed** |

The docs link check (lychee) runs only in CI.

New tests:

- `google.test.ts`: the whole web flow against a mocked Google and API, its failures, and that no secret leaks.
- `internalToken.test.ts`: which tokens the internal route accepts and refuses.
- `signIn.db.test.ts`: every sign-up, linking and refusal rule, and concurrent first sign-ins.
- `auth.test.ts`: email normalization and error details.
- `auth-keys.test.ts`: the key script's output loads, and bad keys are refused without showing them.

Changed tests: `migrate.db.test.ts` lists the two new tables, and `env.test.ts` also runs the two key loaders.

A live run checked the redirect, denied consent, a fake code that Google rejected, and a signed call that created a
user. **A full sign-in with a real Google account has not been tried.**

## Known limitations and follow-ups

- No session: the person is not signed in after the redirect (#12).
- Allowed domains and invitations have no screen or endpoint, and no issue covers one.
- ADR 0006 says people are notified of an automatic link. No notification channel exists, so only the audit log has it.
- Errors are JSON. A login page can present them (#33).
- `docs/INSTALL.md` and `docs/DEPLOYMENT.md` do not mention the signing keys yet; #12 makes them required.
