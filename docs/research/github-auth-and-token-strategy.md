# GitHub auth and token strategy

- Issue: [#49 [Research] GitHub auth and token strategy](https://github.com/Rajnish-J/ADLC/issues/49), spec
  [#74](https://github.com/Rajnish-J/ADLC/issues/74)
- Unblocks: [#11 GitHub OAuth sign-in](https://github.com/Rajnish-J/ADLC/issues/11),
  [#40 GitHub provider core](https://github.com/Rajnish-J/ADLC/issues/40), and through them specs #66 and #71
- Status: recommendation, adopted as [ADR 0009](../adr/0009-github-integration.md) (proposed)
- Researched: 2026-12-22 against docs.github.com (REST API version 2026-03-10). GitHub changes these rules often, so
  check the [sources](#sources) again when #11 and #40 start.

## Question

Which GitHub mechanism should v2 use for sign-in and for repository access, and how should the tokens be stored?

## Recommendation

**Register one GitHub App, and use it for both sign-in and repository access.** Don't register an OAuth App, and keep
fine-grained PATs only as a fallback.

| Use | Mechanism | Token | Stored? |
|---|---|---|---|
| Sign-in (#11) | GitHub App user authorization, web flow with `state` and PKCE `S256` | `ghu_` user access token, 8 h | **No.** Use it once to read `/user` and `/user/emails`, then drop it. |
| Repo read and sync (#40) | GitHub App installation on the repo owner | `ghs_` installation access token, 1 h | **No.** Mint it on demand with the app's JWT, and keep it in memory only. |
| Commits and branches as the user (#41) | GitHub App user authorization, with expiring tokens | `ghu_` 8 h, plus `ghr_` refresh token for 6 months | **Refresh token only**, encrypted. |
| Fallback: dev, or an owner who won't install the app | Fine-grained PAT, one owner per token | `github_pat_` token, user-chosen expiry | Yes, encrypted (`git_connections.credential_enc`, as #8 built it) |

Why:

1. **GitHub recommends it.** "GitHub Apps are preferred to OAuth apps because they use fine-grained permissions, give
   more control over which repositories the app can access, and use short-lived installation access tokens" [A]. The
   one exception GitHub names is access to enterprise-level objects [A], which v2 doesn't need.
2. **An OAuth App can't do read-only.** There is no read-only private repo scope. Reading private code needs `repo`,
   which is "full access to public and private repositories including read and write access to code" [C]. It also
   covers "all of the user's or organization owner's accessible resources" [A]. A GitHub App asks for exactly
   *Contents* and *Metadata*, and only on the repositories the owner picks [A][J].
3. **No long-lived secret sits in our database for the main path.** Installation tokens last 1 hour [D] and are minted
   when needed [D]. The only stored GitHub credential is the user's refresh token, and it rotates on every use [F].
4. **Org restrictions don't block it.** New organizations get OAuth app access restrictions turned on by default [H]. An
   OAuth App would then need owner approval before it could read org repos. "GitHub Apps aren't subject to
   organization application policies" [A]. Instead, an org owner installs the app and picks the repositories [I].
5. **One registration and one secret set.** The GitHub App's client ID and secret drive the sign-in flow (the
   `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` that #3 already loads). The same app issues installation tokens. GitHub
   documents this exact use: "a 'Login with GitHub' button … will use a GitHub App to generate a user access token" [K].
6. **Expiring tokens are coming anyway.** "Starting January 5, 2027, newly registered GitHub Apps and OAuth apps on
   GitHub.com will only support expiring user access tokens" [E]. Either choice means building refresh, so pick the one
   with fine-grained permissions.

## The options compared

| | OAuth App | GitHub App | Fine-grained PAT |
|---|---|---|---|
| Access model | Scopes; everything the user can reach [A] | Fine-grained permissions on the repositories each owner picks [A][I] | Permissions on the repositories of **one** owner [G] |
| Read-only private code | Not possible; `repo` is read/write [C] | Yes: *Contents: read* [J] | Yes |
| Sign-in | Yes: `read:user user:email` [C] | Yes: the user authorizes the app; no scopes [K] | No |
| Token lifetime | No expiry unless the app opts in (`offline_access`), then 8 h + refresh [B]; expiring-only for apps registered from 2027-01-05 [E] | User token 8 h, refresh 6 months [E][F]; installation token 1 h [D] | User picks 1 to 366 days or none; orgs default to a 366-day maximum [G][L] |
| Acts as | The user [A] | The user (user token) or the app bot, `name[bot]` (installation token) [A] | The user |
| Org control | OAuth app access restrictions, on by default for new orgs [H] | The org owner installs it and picks repositories; members can only request it [I] | Orgs can require approval (the default) or block classic PATs [G][L] |
| Several owners | One token covers every owner the user can reach | One installation per account; the same app can be installed on many accounts [I] | One token per owner [G] |
| Rate limit | The user's 5,000/h [A] | Installation tokens scale with repos and org users [A] | The user's |
| Webhooks | Set up per repo and per org [B] | Built in, and turned off when the app is uninstalled [A] | None |
| Revocation | `DELETE /applications/{client_id}/token` and `/grant` [M] | The same endpoints for user tokens [M]; `DELETE /installation/token` [N]; uninstalling | The user deletes it on GitHub |

## Exact permissions and scopes

### GitHub App registration

| Permission | Level | Why | Covers (from [J]) |
|---|---|---|---|
| Account: **Email addresses** | Read | Sign-in: primary verified email | `GET /user/emails`, `GET /user/public_emails` (user token only) |
| Repository: **Metadata** | Read | Repo info, branches list, collaborators | Basic repo endpoints; user and installation tokens |
| Repository: **Contents** | Read and write | Clone, sync, read files, commit, create branches | Contents, git blobs, trees, commits and refs. Write also covers branch rename and merges |

Settings:

- Request no other permissions. The app always has read access to public repositories anyway [I].
- Keep **user-to-server token expiration** turned on. It is the default, and apps registered from 2027-01-05 can't turn
  it off [E][F].
- Set a callback URL for the web flow [K]. See [Callback URLs](#sign-in-11) for the matching rules.
- Set a **Setup URL** and turn on **Redirect on update** [W]. Leave **Request user authorization (OAuth) during
  installation** off, because it disables the setup URL [W]. See [Installation and webhooks](#installation-and-webhooks-40).
- Turn on webhooks, with a webhook URL and a high-entropy secret [Z] (`GITHUB_WEBHOOK_SECRET`).
- Add **Pull requests: write** only when a feature opens PRs. That is out of scope for #26 and #41.
- GitHub Apps "do not use scopes" [K]. The only `scope` value they accept is `offline_access` [E].

### If an OAuth App is ever needed (not recommended)

| Need | Scope | Source |
|---|---|---|
| Profile | `read:user` | [C] |
| Email addresses | `user:email` | [C] |
| Private repo read or write | `repo`: full read and write, no narrower option | [C] |

## Endpoints

### Sign-in (#11)

| Step | Endpoint | Notes |
|---|---|---|
| Authorize | `GET https://github.com/login/oauth/authorize` | `client_id`, `redirect_uri`, `state`, `code_challenge`, `code_challenge_method=S256` ("the `plain` code challenge method is not supported") [B][E]. Optional `prompt=select_account` [B]. Don't send `scope`. |
| Exchange | `POST https://github.com/login/oauth/access_token` | `client_id`, `client_secret`, `code`, `redirect_uri`, `code_verifier`. Send `Accept: application/json` [B][E]. The code expires after 10 minutes [B]. |
| Profile | `GET https://api.github.com/user` | The stable `id` becomes `oauth_identities.provider_account_id`. `email` can be `null` [O]. |
| Email | `GET https://api.github.com/user/emails` | Take the entry where `primary` and `verified` are both true. Fields: `email`, `primary`, `verified`, `visibility` [P]. |

Error handling:

- Abort if `state` doesn't match [B].
- Exchanging the code fails with `unverified_user_email` when the user's primary email isn't verified [J2]. Surface it
  as a typed error, per #11 and the #9 rules.

Callback URLs:

- An app can register up to 10 callback URLs. When there is more than one, send `redirect_uri` to choose one. Without
  it, GitHub uses the first [V].
- Keep wildcard matching off, so the redirect URL must match a callback URL exactly [V]. Apps registered with a single
  callback URL before 2026-08-03 have it on by default, so check the setting [V].
- No `#` fragments. From 2027-02-01 GitHub rejects authorization requests whose redirect URL has a fragment [V].
- Development and production use separate apps, as [ADR 0006](../adr/0006-identity-linking-and-session-model.md)
  requires for OAuth clients. The production app registers no `localhost` callback.

### Repository access (#40, #41)

| Step | Endpoint | Token |
|---|---|---|
| App JWT | Sign RS256 with the app private key: `iss` = client ID, `iat` = now - 60 s, `exp` ≤ 10 min [Q] | — |
| Find the user's installations | `GET /user/installations` [N] | User token |
| Repos in an installation | `GET /user/installations/{installation_id}/repositories` [N] (user view); `GET /installation/repositories` [N] (app view) | User token / installation token |
| Mint an installation token | `POST /app/installations/{installation_id}/access_tokens`, with `Authorization: Bearer <JWT>`. Narrow it with `repositories` or `repository_ids` (up to 500) and `permissions` [D] | JWT |
| Validate a repo before linking | `GET /repos/{owner}/{repo}` (Metadata) [J] | Installation token |
| Clone or fetch (#40: `ls-remote` + shallow fetch) | `https://x-access-token:<TOKEN>@github.com/{owner}/{repo}.git`. Needs the *Contents* permission [R] | Installation token |
| Commit or create a branch as the user (#41) | Git push over HTTPS, or the git data API (`/repos/{owner}/{repo}/git/...`) [J] | User token |
| Refresh the user token | `POST https://github.com/login/oauth/access_token` with `grant_type=refresh_token`, `refresh_token`, `client_id`, `client_secret` [F] | — |
| Revoke on disconnect | `DELETE /applications/{client_id}/grant`, Basic auth with client ID and secret. This deletes all the user's tokens for the app [M] | — |
| Revoke a minted token early | `DELETE /installation/token` [N] | That installation token |
| Check a stored token | `POST /applications/{client_id}/token`. An invalid token returns 404 [M] | — |

Use the user token for writes:

- A user token "only has permissions that both the user and the app have" [E]. So GitHub enforces the user's own repo
  rights and branch protection. That backs up v2's RBAC (#15): a v2 developer who can't push on GitHub can't push
  through v2.
- The commit is attributed to the user [A], which #41 asks for.
- If the user has no valid refresh token, send them through the authorize step again. Don't fall back to the
  installation token for writes.

### Installation and webhooks (#40)

Connecting an owner takes two steps. Step 1 is needed anyway for writes (#41), and step 2 can't be trusted without it:

1. **Authorize.** The user goes through the web flow above. v2 stores the refresh token, as described under
   [Storage and encryption](#storage-and-encryption).
2. **Install.** The user picks the owner and the repositories on GitHub's install page, then returns to v2's setup URL.

| Step | What | Notes |
|---|---|---|
| Install page | `https://github.com/apps/{slug}/installations/new` [T] | `{slug}` is `GITHUB_APP_SLUG`. An optional `state` query parameter "preserve[s] the state of the application page" [T]. The docs don't say it reaches the setup URL, so don't depend on it: tie the return to the v2 session instead. |
| Setup URL | GitHub redirects here after install, with an `installation_id` query parameter [U] | Turn on **Redirect on update** so the user also comes back after changing the repository selection [U][W]. |
| Check the installation | `GET /user/installations` with the user token [N]; accept only an `installation_id` in the result | GitHub warns: "Bad actors can hit this URL with a spoofed `installation_id`", and says to generate a user token and "check that the installation is associated with that user" [U]. |
| Save | One `git_connections` row (`kind = app_installation`) from the installation's `id`, `account.login`, `account.type` and `repository_selection` [N] | Then list repositories with `GET /user/installations/{installation_id}/repositories` [N]. |

Settings on the app registration:

- **Leave "Request user authorization (OAuth) during installation" off.** With it on, the setup URL can't be set, and
  users go to the callback URL instead [W]. GitHub also always uses the **first** callback URL then: "If you want to
  control which callback URL is used, do not select **Request user authorization (OAuth) during installation**" [E].
- `setup_action` is not documented on any page read, so don't depend on it. Treat every setup-URL hit as "re-check
  this user's installations".

Webhooks: these keep `git_connections` and `github_user_tokens` in step with GitHub. Every payload sent to an app
carries the `installation` object [X].

| Event | Actions | v2 reaction |
|---|---|---|
| `installation` | `created`, `deleted`, `new_permissions_accepted`, `suspend`, `unsuspend` [X] | `deleted`: set `revoked_at` on the connection, and mark its project repositories. `suspend` and `unsuspend`: pause and resume syncing. `created`: no action. The setup-URL step links the installation, because the webhook can't say which v2 user installed it. |
| `installation_repositories` | `added`, `removed`, with `repositories_added`, `repositories_removed` and `repository_selection` [X] | Update `repository_selection`, and mark linked repositories that were removed. "When repository\_selection changes from all to selected, this array [`repositories_removed`] is empty" [X], so check access again with a fresh installation token. |
| `installation_target` | Account renamed: `account`, `changes`, `target_type` [X] | Update `git_connections.owner`. |
| `github_app_authorization` | None listed. Fires when "a user revokes their authorization of a GitHub App" [X] | Delete the user's `github_user_tokens` row. This "does not uninstall the GitHub App" [X], so keep the connection. A revoked token gets 401 Bad Credentials [X]. |

- `installation` and `installation_repositories`: "All GitHub Apps receive this event by default. You cannot manually
  subscribe to this event" [X]. `github_app_authorization`: an app "receives this webhook by default and cannot
  unsubscribe" [X]. The docs don't say this for `installation_target`. If the registration lists it, subscribe to it.
- No other event subscriptions are needed for #40. Syncing pulls on demand.

Checking deliveries:

- **Signature:** verify `X-Hub-Signature-256` before parsing the body. It is an HMAC hex digest (SHA-256) of the raw
  body, keyed with `GITHUB_WEBHOOK_SECRET`, and "always starts with `sha256=`" [Y]. Compare with
  `crypto.timingSafeEqual`, and "never use a plain `==` operator" [Y]. Ignore `X-Hub-Signature`, which is SHA-1 and
  "only included for legacy purposes" [Y]. The page gives a test vector for the unit test [Y].
- **Secret:** "a random string of text with high entropy" [Z]. Store it like the client secret.
- **Respond fast:** return 2XX within 10 seconds, or GitHub "considers the delivery a failure" [AA]. Queue the work and
  answer first [AA].
- **Duplicates:** keep `X-GitHub-Delivery` and drop repeats. A redelivery keeps the same value [AA].
- **Missed deliveries:** after downtime, "you should redeliver missed webhooks" [AA]. The docs don't describe automatic
  retries, so the failed-mint and failed-refresh checks below remain the backstop.

## Token lifetime, refresh and revocation

- **Installation token:** 1 hour [D]. Cache it in memory per installation and mint a new one about 5 minutes before
  expiry. Never write it to the database or the logs.
- **User access token:** 8 hours [E].
  - Refresh token: 6 months [E][F].
  - Refresh tokens are single-use: "Once you use a refresh token, that refresh token and the old user access token will
    no longer work" [F]. So store the new pair in the same transaction, and serialize refreshes per user to avoid races.
  - An expired refresh token returns `bad_refresh_token` [B]. Treat that as "reconnect GitHub".
- **App private key:** keys don't expire [S]. Up to 25 keys can be active, so rotate by adding a new key before
  revoking the old one [S].
- **Fine-grained PAT (fallback):**
  - It expires on a date the user picks, up to the org's maximum, which defaults to 366 days [G][L].
  - Org approval is required by default. Until it's approved, the token "will only be able to read public resources"
    [G][L].
  - Store `expires_at` when known, and warn before it expires.
- **Revocation:**
  - **Disconnect in v2:** call `DELETE /applications/{client_id}/grant` [M], then delete the stored refresh token.
  - **Owner uninstalls on GitHub:** the `installation` webhook arrives with `deleted` [X], and after that webhooks
    turn off [A]. Set `git_connections.revoked_at`, and `project_repositories.status` with it. If the webhook was
    missed, do the same when the next token mint fails.
  - **User revokes the app on GitHub:** the `github_app_authorization` webhook arrives [X][E]. Delete the user's
    `github_user_tokens` row. The installation stays. A missed webhook shows up as `bad_refresh_token` [B] on the
    next refresh.
  - **Fine-grained PAT:** the user deletes it on GitHub. The next validation fails.

## Org restrictions

- **GitHub App:**
  - Anyone can install it on their personal account. Org owners install it on their org.
  - A member who selects the org sends the owner a request instead [I].
  - Org owners can also block installation by repository admins [I].
- **OAuth App:** new orgs restrict OAuth app access by default, and members must ask an owner to approve the app [H].
  This is the main practical reason not to use an OAuth App for repo access.
- **PATs:**
  - Orgs can require approval for fine-grained PATs (the default) and can block classic PATs completely [G][L].
  - Never accept classic PATs. They have no expiry requirement [L], and a blocked one fails with 403 [G].

## Does one connection cover several owners?

- **GitHub App:** no. There is one installation per account, and the same app can be installed on many accounts [I].
  One **user token** does reach every installation the user can access, through `GET /user/installations` [N].
- **Fine-grained PAT:** no. "Each token is limited to access resources owned by a single user or organization" [G].
- **v2 model:**
  - One `git_connections` row per installation, so per owner.
  - A project's repository points at the connection for its owner.
  - A PAT row is also per owner.

## Storage and encryption

| Secret | Where | How |
|---|---|---|
| App private key (PEM, PKCS#1 [S]) | Secrets manager or key vault, ideally "sign-only" [S]. Env var (`GITHUB_APP_PRIVATE_KEY`) only in dev; GitHub calls that "not as strong" [S] | Never in the repo, "even if your code is stored in a private repository" [S] |
| App client secret, webhook secret | Secrets manager; env in dev | Loaded through the existing env schema (#3) |
| User refresh token (`ghr_`) | Database, encrypted | AES-256-GCM, a random 96-bit IV per value, a `v1:` key-version prefix, key `REPO_CREDENTIAL_KEY` (#8 already enforces the prefix) |
| Fine-grained PAT (fallback) | Database, encrypted | Same as the refresh token. Show only the last 4 characters (`credential_hint`) |
| Installation token, user access token | Memory only | Never stored or logged |

Rules:

- **Key rotation:** add `v2:` and re-encrypt in the background. The prefix says which key to use.
- **Logging:** redact anything matching `gh[opusr]_` or `github_pat_` in the logger.
- **Cloud-agnostic:** `REPO_CREDENTIAL_KEY` comes from env today. A later KMS adapter can wrap it (envelope
  encryption) without a schema change.

## Impact on other tickets

| Ticket | What changes |
|---|---|
| **#11** GitHub sign-in | Uses the **GitHub App's** user authorization, not an OAuth App. Edit the acceptance criterion "Scopes are `read:user user:email`" to "GitHub App with Account → Email addresses: read; no OAuth scopes". PKCE (`S256`) and `state` stay as written. Drop the sign-in `ghu_` token after reading `/user` and `/user/emails`. |
| **#40** GitHub provider core | Linking means "install the app on the owner and pick the repo". Clone with an installation token through `x-access-token`. The criterion "validate a token against GitHub before saving" applies only to the **PAT fallback**. New env: `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_APP_SLUG`, `GITHUB_WEBHOOK_SECRET`. |
| **#41** Commit, branch | Push with the **user's** token, refreshed from the stored `ghr_`. Re-authorize when refresh fails. |
| **#26** Repository endpoints | Add "connect GitHub", which authorizes the app if the user has no refresh token and then redirects to the install page. Add a setup-URL route that checks `installation_id` against `GET /user/installations`, a webhook route, and "disconnect", which revokes the grant. See [Installation and webhooks](#installation-and-webhooks-40). |
| **#14** Extension PATs | No change. These are v2's own `sdlc_pat_` tokens, not GitHub tokens. |
| **#9** Identity ADR | **Done.** [ADR 0006](../adr/0006-identity-linking-and-session-model.md) has merged and leaves the mechanism to this report. [ADR 0009](../adr/0009-github-integration.md) (proposed) records it: GitHub sign-in uses the GitHub App's user authorization. A GitHub account can only produce a token if its primary email is verified [J2]. |
| **#8** Schema | **Done** in migration `0007_github_app_connections` (on `develop`). `git_connections` has `kind` (`app_installation` \| `pat`), `installation_id` (unique per org), `account_type` (`user` \| `organization`), `repository_selection` (`all` \| `selected`), `expires_at` and `revoked_at`. `credential_enc` and `credential_hint` are nullable, with check constraints per kind. `github_user_tokens` holds one encrypted refresh token per user (`refresh_token_enc` with the `v1:` prefix, `refresh_expires_at`). No further migration is needed for #40. |

## Risks and open points

- **Rules change.** The 2027-01-05 expiring-token change [E] and the new stateless installation token format (rolling
  out from 2026-04-27, so tokens may no longer be exactly 40 characters [D]) show how often this moves. Don't validate
  token length or format beyond the prefix.
- **Not documented, so not relied on.** None of the pages read documents these:
  - `setup_action` on the setup URL;
  - whether the install page's `state` reaches the setup URL;
  - automatic retries of failed webhook deliveries;
  - whether `installation_target` is delivered without subscribing.

  The design above works without any of them: the session ties the setup return to the user, failed mints and refreshes
  catch missed webhooks, and `installation_target` is subscribed to when offered.
- **Callback rules are changing.** Fragments are rejected from 2027-02-01, and wildcard matching changed for apps
  registered after 2026-08-03 [V]. Register exact callback URLs with no fragment.
- **Enterprise objects.** If v2 ever needs enterprise-level resources, that is the one case where GitHub still prefers
  an OAuth App [A]. It is out of scope by the map.
- **GitHub Enterprise Server** isn't covered. Re-check every lifetime and endpoint before supporting it.

## Sources

All read on 2026-12-22.

- [A] [Differences between GitHub Apps and OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/differences-between-github-apps-and-oauth-apps)
- [B] [Authorizing OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps). Also [Deciding when to build a GitHub App](https://docs.github.com/en/apps/creating-github-apps/about-creating-github-apps/deciding-when-to-build-a-github-app) for the webhooks and rate-limit wording.
- [C] [Scopes for OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps)
- [D] [Generating an installation access token for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app)
- [E] [Generating a user access token for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-user-access-token-for-a-github-app)
- [F] [Refreshing user access tokens](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/refreshing-user-access-tokens)
- [G] [Managing your personal access tokens](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens)
- [H] [About OAuth app access restrictions](https://docs.github.com/en/organizations/managing-oauth-access-to-your-organizations-data/about-oauth-app-access-restrictions)
- [I] [Installing a GitHub App from a third party](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party)
- [J] [Permissions required for GitHub Apps](https://docs.github.com/en/rest/authentication/permissions-required-for-github-apps). Also [Choosing permissions for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/choosing-permissions-for-a-github-app) [J2] for `unverified_user_email` and the user-and-app intersection.
- [K] [Building a "Login with GitHub" button with a GitHub App](https://docs.github.com/en/apps/creating-github-apps/writing-code-for-a-github-app/building-a-login-with-github-button-with-a-github-app)
- [L] [Setting a personal access token policy for your organization](https://docs.github.com/en/organizations/managing-programmatic-access-to-your-organization/setting-a-personal-access-token-policy-for-your-organization)
- [M] [REST API: OAuth authorizations for apps](https://docs.github.com/en/rest/apps/oauth-applications)
- [N] [REST API: GitHub App installations](https://docs.github.com/en/rest/apps/installations)
- [O] [REST API: Users](https://docs.github.com/en/rest/users/users)
- [P] [REST API: Emails](https://docs.github.com/en/rest/users/emails)
- [Q] [Generating a JSON Web Token (JWT) for a GitHub App](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-a-json-web-token-jwt-for-a-github-app)
- [R] [Authenticating as a GitHub App installation](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
- [S] [Managing private keys for GitHub Apps](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/managing-private-keys-for-github-apps)
- [T] [Sharing your GitHub App](https://docs.github.com/en/apps/sharing-github-apps/sharing-your-github-app)
- [U] [About the setup URL](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-setup-url)
- [V] [About the user authorization callback URL](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/about-the-user-authorization-callback-url)
- [W] [Registering a GitHub App](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/registering-a-github-app)
- [X] [Webhook events and payloads](https://docs.github.com/en/webhooks/webhook-events-and-payloads): sections `github_app_authorization`, `installation`, `installation_repositories` and `installation_target`, and the common `installation` property
- [Y] [Validating webhook deliveries](https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries)
- [Z] [Using webhooks with GitHub Apps](https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/using-webhooks-with-github-apps)
- [AA] [Best practices for using webhooks](https://docs.github.com/en/webhooks/using-webhooks/best-practices-for-using-webhooks)
