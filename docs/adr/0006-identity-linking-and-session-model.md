# 0006: Identity linking and session model

**Status:** accepted, 2026-12-22 ([#9](https://github.com/Rajnish-J/ADLC/issues/9), spec
[#66](https://github.com/Rajnish-J/ADLC/issues/66)). Decided with and signed off by the repo owner; the security
review's changes are folded in. Some parts are decided but [not built yet](#not-built-yet).

## Context

People sign in to v2 with Google or GitHub. One person can have both accounts, and the platform must treat them as
one user. The Next.js app (`apps/web`) is a backend-for-frontend (BFF): the browser talks only to it, and it calls the
Fastify API (`apps/api`). The API calls the Python orchestrator. The VS Code extension calls the API without a
browser.

The schema from [#6](https://github.com/Rajnish-J/ADLC/issues/6) already has the pieces this builds on:

- `users` belongs to one organization; its `email` is unique and lowercase.
- `oauth_identities` has the primary key `(provider, provider_account_id)`, a lowercase `email` and `user_id`, and
  cascades on user delete.
- `AUTH_MODE` (`dev` or `oauth`, default `oauth`) and `AUTH_SESSION_SECRET` are read in `packages/core/src/env.ts`.
  The web app has no database access ([0005](0005-environment-loading.md)).

Issues #10 to #14 build sign-in, sessions, the dev bypass and personal access tokens. They need every identity
decision settled first.

## Decision

### Who owns what

- **The API owns users, identities and sessions.** It is the only service that reads or writes those tables. The web
  app stays without database access.
- The web app runs the OAuth flows and holds the session cookie. For everything else it calls the API.

### Identities and linking

- **One user, many identities.** A user has at most one identity per provider (Google, GitHub). An identity is found
  by `(provider, provider_account_id)`, never by email:
  - Google: the ID token's `sub`.
  - GitHub: the numeric user `id`, never `login`.
- **Verified email only.** Sign-in needs an email the provider says is verified:
  - **Google:** the ID token's `email`, with `email_verified: true`.
  - **GitHub:** the entry in `GET /user/emails` that is both `primary` and `verified`. `GET /user` alone can return
    `email: null`.
  - Addresses at `users.noreply.github.com` never match or create a user.
  - If there is no verified email, sign-in is rejected with a message telling the person to verify one with the
    provider.
- **Emails are compared after ASCII lowercasing only**, in one shared function. Dots and `+tags` are not folded.
- **Who may sign up:** a first sign-in creates a user only if one of these holds:
  - The verified email's domain (the part after the last `@`, matched exactly, so subdomains don't match) is on the
    organization's allowed-domain list.
  - A pending invitation exists for that address.

  Anyone else is rejected. A new user gets `org_role = member`, unless the invitation says otherwise.

- **First sign-in with an identity** (no row yet for `(provider, provider_account_id)`), using the lowercased
  verified email:
  1. **No user has that email:** apply the sign-up rule above, then create the user and the identity.
  2. **A user has that email:** link the new identity to that user automatically, but only when both of these hold:
     - The incoming provider is **authoritative** for the address. Only Google can be: when the email ends in
       `@gmail.com`, or when the ID token's `hd` claim is present and equals the email's domain. GitHub never
       re-verifies addresses, so it is never authoritative.
     - One of the user's existing identities **currently** reports the same address in `oauth_identities.email`.

     Otherwise sign-in is rejected with: "An account with this email exists. Sign in with your other provider and
     link this one from Settings."

  3. Every automatic link is written to the audit log (#16), and the user is notified in the web app
     ([#135](https://github.com/Rajnish-J/ADLC/issues/135)): a notification under the bell in the header says which
     provider was linked and when. Email notifications are not built; v2 sends no mail.
- **Later sign-ins** find the identity by account id and update `oauth_identities.email` when the provider now
  reports another address. They never move an identity to another user, and never change `users.email` on their own.
- **Linking from Settings** ([#241](https://github.com/Rajnish-J/ADLC/issues/241)): a signed-in user starts the provider's flow on the page **Account**, or on the way from
  VS Code. It is never done because two addresses match. It needs a sign-in within the last 10 minutes. It succeeds only if the callback returns to
  the same live session that started it. It is rejected when:
  - the provider account already belongs to a different user (an identity is never moved);
  - the verified email belongs to a different user;
  - the user already has another identity of that provider;
  - the user saved a GitHub token of another GitHub account ([0009](0009-github-integration.md)).

  The link is audited, the user is notified, and the session goes on under a new id. Two users who already have an account
  each are not merged: the link says so and changes nothing.
- **Unlinking** is allowed only while the user keeps at least one other identity. It runs in one transaction that
  locks the user's row, so two unlinks can't race to zero identities. It needs a sign-in within the last 10 minutes too, and
  taking GitHub off also drops what the platform got to act there as the user.
- **Provider tokens do not reach the web app, and one thing of GitHub is kept** ([#240](https://github.com/Rajnish-J/ADLC/issues/240)). The web app passes the code of GitHub
  on, and the API trades it. The access token reads the profile and the emails. What renews it is kept encrypted, so that a
  sign-in with GitHub also connects GitHub for commits ([0009](0009-github-integration.md)). Without a vault, or when the
  account is connected to somebody else, the sign-in works all the same, without that. Nothing of Google is kept. Research [#49](https://github.com/Rajnish-J/ADLC/issues/49) decides two things:
  - which GitHub mechanism signs people in (GitHub App user authorization or an OAuth App);
  - every repository-access token.

  The rules here hold either way.

### OAuth flow

- **Library:** the web app runs the flows with [`arctic`](https://arcticjs.dev/), using the authorization code flow
  with `state`. It uses PKCE `S256` wherever the provider supports it, which Google always does.
- **Flow cookie:** `state`, the PKCE verifier and the return path go in `__Host-adlc_oauth`. The cookie lives
  10 minutes, is httpOnly, Secure and SameSite=Lax, and is deleted on every callback, whatever the outcome. A link
  flow also stores the starting session's id hash in it.
- **Redirect URI:** `redirect_uri` is built from `WEB_URL`, never from request headers.
- **OAuth clients:** production and development use separate clients. The production client has no `localhost`
  redirect URIs.
- **Return path:** the path a user returns to after sign-in must be relative, starting with exactly one `/`
  (not `//` or `/\`). Anything else goes to `/`.
- **Google ID token:** checked for `iss`, for `aud` equal to our client id, and for `exp`.
- **After the callback:** the web app sends the verified provider claims to the API's internal auth routes (see API
  bearer). The API applies the linking rules and creates the session.

### Web sessions

- **Server-side sessions.** A `sessions` table (built in #12) holds one row per signed-in browser:
  - columns: `id`, `user_id`, `created_at`, `last_seen_at`, `expires_at`, `revoked_at`;
  - the session id is 32 random bytes, and the table stores only its SHA-256 hash, so a database leak does not yield
    live sessions.
- **Cookie:** `__Host-adlc_session` holds the session id.
  - It is encrypted and authenticated (AEAD) with a key derived from `AUTH_SESSION_SECRET` by HKDF. Each purpose
    uses a distinct label.
  - Flags: `HttpOnly`, `Secure`, `SameSite=Lax`, `Path=/`, no `Domain`.
  - The `__Host-` prefix and `Secure` are dropped only when `WEB_URL` is `http://localhost` or `http://127.0.0.1`.
    Boot fails if that would happen in production.
- **Lifetime:** `expires_at = min(last_seen_at + 7 days, created_at + 30 days)`.
  - Each use slides `last_seen_at`, written at most once a minute.
  - After either limit the user signs in again.
  - The API enforces expiry on every request (see API bearer).
- **Rotation:** a new session id is issued, and the old row revoked, in two cases:
  - on sign-in, which stops session fixation;
  - when the user links or unlinks an identity.
- **Role changes:** when an admin changes a user's org role, all of that user's sessions are revoked, so the new role
  applies at their next sign-in. Services read roles from the database anyway (see API bearer).
- **Revocation:**
  - Sign-out is a POST. It revokes the row and clears the cookie.
  - "Sign out everywhere" revokes every session row of the user, and offers to revoke their personal access tokens
    too (default: yes).
  - A revoked or expired row is never revived.

### API bearer

- **Minting:** for every call to the API, the web app mints a **JWT signed with EdDSA (Ed25519)** that lives
  **5 minutes**.
  - Header: `alg: EdDSA`, `typ: adlc+jwt`, `kid`.
  - Claims: `iss` (the web URL), `aud: adlc-api`, `sub` (user id), `sid` (session id hash), `iat`, `exp`.
  - The token carries no role. Services read roles from the database and call `can()` (#15).
- **Transport:** the browser never sees the bearer. It goes server to server in `Authorization: Bearer`.
  Authorization headers are never logged.
- **Verification:** the API accepts a bearer only if all of these hold:
  - the signature is valid, with `alg` exactly `EdDSA` and the key taken from the configured JWKS by `kid`;
    `jku`, `jwk` and `x5u` headers are ignored;
  - `typ`, `iss` and `aud` match;
  - `exp`, `iat` and `nbf` hold, each with at most 30 s of clock skew;
  - `exp - iat` is at most 300 s;
  - a `sid` is present, and its session row is not revoked, not past `expires_at`, and has `user_id` equal to `sub`;
  - the user has no `deleted_at`.

  A revoked session stops working at once, not only when its token expires.

- **Internal auth routes:** sign-in, linking, unlinking, session creation, rotation and sign-out run in the API,
  behind internal routes that the web app calls.
  - These routes accept only a token with `aud: adlc-api-auth` and a lifetime of at most 60 s.
  - The verified provider claims travel in the request body.
  - Normal routes never accept `adlc-api-auth`, and internal routes never accept `adlc-api`.
- **Keys:** the web app holds the private key. It is read only in a `server-only` module and is never a
  `NEXT_PUBLIC_` variable. The API holds only the public keys, as a JWKS document, so it cannot mint tokens.
- **Rotating the signing key:**
  1. Generate a new Ed25519 key pair with a new `kid`.
  2. Add its public key to the API's JWKS next to the old one, and deploy the API.
  3. Switch the web app to sign with the new key, and deploy it.
  4. After at least 5 minutes plus the clock skew, remove the old public key.
  - **Suspected leak:** skip the wait, remove the old key at once, and also revoke every session. Anyone holding the
    old key could otherwise mint bearers for a known `sid` until that session ends.
- **Rotating `AUTH_SESSION_SECRET`** signs everyone out, because cookies made with the old key no longer decrypt. Do
  it only for a suspected leak, and say so in the release notes.
- **Required in `oauth` mode:** `AUTH_SESSION_SECRET` (at least 32 random bytes) and the signing-key variables. Boot
  fails without them.

### Orchestrator

- **The API never forwards a user bearer or a personal access token to the orchestrator.**
- **API to orchestrator:** the API calls the orchestrator with `ORCHESTRATOR_TOKEN` and states the acting user and the
  run id in the request. The orchestrator acts only within that run.
- **Orchestrator to API:** callbacks carry `ORCHESTRATOR_TOKEN` plus the run id. The API authorizes each callback
  against the user who started the run, checking `can()` and `deleted_at` again.
- **Losing access:** the API checks the access of the person who started a run again before it hands out a step or
  takes a result. When a person loses the right to drive their runs, their open runs are also cancelled, so that the
  coding agent in their VS Code is told to stop ([#134](https://github.com/Rajnish-J/ADLC/issues/134)):
  - removed from a project, or given a project role that may not run workflows: their runs in that project;
  - an org admin made a member: their runs in projects where they are not a member who may run workflows;
  - their account deleted: all of their runs, once account deletion exists.

  The audit log records each cancellation with its reason. **Signing out everywhere does not cancel runs:** the person
  still has access, and the extension drives runs with an access token, which they may keep.

### CSRF

- The session cookie is `SameSite=Lax`, so browsers don't send it on cross-site POST, PUT, PATCH or DELETE requests.
- **Same-origin check:** a single web-app middleware covers every request whose method is not GET, HEAD or OPTIONS;
  routes don't opt in. It allows a request only in two cases:
  - `Sec-Fetch-Site` is `same-origin`;
  - `Sec-Fetch-Site` is absent and `Origin` exactly equals the `WEB_URL` origin.

  It rejects with 403:
  - `same-site`, `cross-site` and `none`;
  - a missing `Origin`, and `Origin: null`.

- **No header trickery:** the origin is compared with `WEB_URL`, never with `Host` or `X-Forwarded-Host`.
  Method-override headers and parameters are ignored.
- **Safe methods:** GET and HEAD never change state, and a GET handler never calls a mutating API route. Tests enforce
  both.
- **The one exception:** the OAuth callbacks are GETs, protected by `state` and PKCE instead.
- **No cookies at the API:** the API never reads cookies. No separate CSRF token is used.
- Pages send `Content-Security-Policy: frame-ancestors 'none'`, as part of a full policy
  ([#133](https://github.com/Rajnish-J/ADLC/issues/133)). The web app's proxy sets it with a new nonce for each request.
  Scripts run only with that nonce (`'strict-dynamic'`, no `'unsafe-inline'`), and `object-src 'none'`, `base-uri 'none'`
  and `form-action 'self'` are set too. The policy is in `apps/web/src/csp.ts`.

### Other clients and modes

- **VS Code extension:** signs in through the browser ([#237](https://github.com/Rajnish-J/ADLC/issues/237)), or with a
  personal access token that the person copies. Never with a Google or GitHub token: the platform could not tell for which
  app such a token was made, so the GitHub sign-in of VS Code itself is not used.
- **The choices in VS Code** ([#243](https://github.com/Rajnish-J/ADLC/issues/243)): **Continue with GitHub**, or paste an access token of ADLC. `GET /api/v1/sign-in` says
  which ways the server has. The browser alone is offered only in dev mode, and for servers that do not say it.
  - With GitHub, `/connect` makes sure that GitHub is linked before it asks about the computer. Somebody who is signed in
    without it is asked once to link it. Somebody who is not signed in can say that they use Google in ADLC, so that they do
    not get a second account by accident.
  - Linking and the yes to the computer are two clicks, because reading a page must not change anything.
- **Sign-in through the browser:** the person says yes in the web app, and nobody copies a token.
  - The window makes two random values of 32 bytes: a secret that never leaves it, and a `state`. It opens `/connect` in
    the web app with the SHA-256 of the secret (the S256 method of PKCE), the `state` and the name of the computer.
  - The yes needs a session signed in within the last 10 minutes. The API answers with a code, and the web app opens
    `vscode://adlc.adlc-extension/signed-in` with the code and the `state`. Only a fixed list of editors can be opened.
  - The window sends the code with its secret to `POST /api/v1/sign-in/computer` and gets its access token. **No link ever
    holds a token.** A code works once, for 5 minutes, and only with that secret: whoever steals the link can do nothing
    with it, and cannot use it up either. Codes are stored hashed and deleted when used.
  - **This access token never expires**, also when nobody uses it. The repo owner decided that, because having to sign in
    again and again was the problem. It ends when the person signs out in VS Code, removes the computer under
    **Settings → Access tokens**, signs out everywhere with the option for tokens, or loses the account.
  - **The risk:** on a lost, stolen or sold computer the sign-in works until the person removes it. So each computer is in
    the list with its name and last use, and one that was not used for 90 days is marked.
  - It is a row in `personal_access_tokens` with the kind `computer`, so every rule for a PAT below holds for it too. A
    check in the database keeps an end date on every other token.
- **Personal access tokens** (`sdlc_pat_` prefix, hashed at rest, shown once; see #14) are for scripts, and for VS Code on
  a computer without a browser. They end after 30, 90 or 365 days.
  - The API accepts a PAT in place of a bearer. A PAT is not a session, so the cookie and CSRF rules don't apply.
  - Creating a PAT needs a session signed in within the last 10 minutes; otherwise the user signs in again.
  - PAT creation, also for a computer, is audited, and the user is notified in the web app with the token's name, hint, client and time,
    never the token ([#135](https://github.com/Rajnish-J/ADLC/issues/135)).
  - A PAT cannot create PATs, link or unlink identities, change the email or delete the account. Those actions
    require a session.
- **Dev bypass:** `AUTH_MODE=dev` signs in a seeded user without OAuth (#13).
  - **When it's allowed:** only when `NODE_ENV` is exactly `development` or `test` and `WEB_URL` is
    `http://localhost` or `http://127.0.0.1`.
  - **Otherwise boot fails** in every service, the orchestrator included. The same rule goes in
    `tests/env-cases.json`.
  - **What it changes:** only how the web app creates a session. Bearer verification in the API is identical in both
    modes.
  - The dev sign-in route is not registered when `AUTH_MODE=oauth`.

### Account deletion

- **Re-authentication:** deleting an account needs a sign-in within the last 10 minutes.
- **Soft delete:**
  - set `users.deleted_at`;
  - replace the email with `deleted+<user id>@invalid`, which no provider can verify;
  - clear the display name and avatar;
  - delete the user's identities, sessions and personal access tokens;
  - cancel their in-flight runs (`cancelRunsWithoutAccess` in `apps/api/src/runs/revoke.ts`).
- **Audit:** the user id stays, so audit entries, which are never edited or deleted, still point at a real row.
- **Signing up again:** the same Google or GitHub account can later sign up again as a new user, subject to the
  sign-up rule.
- **Last admin:** the last org admin cannot delete their own account until someone else is made an admin.

## Consequences

- **#10 and #11:**
  - implement the verified-email, sign-up, authority and linking rules through the API's internal auth routes;
  - write no provider tokens to the database (changed by [#240](https://github.com/Rajnish-J/ADLC/issues/240) for GitHub);
  - add a unique constraint on `oauth_identities (user_id, provider)`.
- **#12:**
  - adds the `sessions` table, the cookie, rotation, revocation and the CSRF middleware;
  - adds the internal auth routes and the two token audiences;
  - adds EdDSA minting in the web app and bearer verification in the API;
  - adds the signing-key variables (private key in the web app, JWKS in the API) to `.env.example`, both validators
    and the shared env cases, per [0005](0005-environment-loading.md).
- **#13** adds the dev-bypass boot rule to every service. **#14** builds PATs on the rules above.
- **New schema, to be built by a follow-up issue before sign-up can work:**
  - the organization's allowed-domain list;
  - an invitations table (email, role, inviter, expiry, accepted_at);
  - `users.deleted_at`. Queries for active users must filter it.
- **Cost of revocation:** each API call costs one indexed session lookup. That buys instant revocation.
- **Operational procedure:** the signing-key rotation steps above are the procedure spec #66 asks for.
- **Residual risk:** a GitHub account with a stale but verified address on an allowed domain can still sign up as a
  new user when no user has that address. Removing ex-employees from the allowed domain's mail system doesn't close
  this; invitations-only sign-up would.

## Not built yet

As of 2027-01-02. The decisions above still hold, and whoever builds these follows them.

- **Merging two accounts** that one person already has.
- **Account deletion.** `users.deleted_at` exists, and sign-in, sessions and access tokens respect it, but nothing sets it.
- **Managing sign-up.** Sign-in accepts invitations, but nothing creates them. An org admin can change the allowed domains
  with `PATCH /api/v1/org/settings`; the web app has no page for it.

## Alternatives considered

- **Auto-link on any verified email match:** simpler, but a stale or recycled address, which GitHub never re-checks,
  or an expired domain recreated at Google, would hand over an existing account.
- **Open sign-up:** anyone with a Google or GitHub account would become an org member.
- **Stateless encrypted cookie with a per-user version counter:** no table, but revocation is all or nothing per
  user, and "sign out this device" is impossible.
- **HS256 bearer with a shared secret:** simpler, but every service holding the secret could mint tokens for any user.
- **Forwarding the user bearer to the orchestrator:** it would expose a token that is valid against the public API to
  a service that runs LLM agents. It would also skip session revocation, and break for PAT calls and for runs longer
  than 5 minutes.
- **Giving the web app database access:** two services would own the auth tables, and 0005 would change.
- **Auth.js (next-auth v5):** owns its own schema and session model, so our `oauth_identities` table, linking rules
  and EdDSA bearer would fight the library.
- **A CSRF double-submit token as well:** `SameSite=Lax` plus the origin check already gives this defense in depth;
  the token would add wiring through every form and fetch.
- **Hard delete of users:** breaks the foreign keys from audit entries, which must never change.
