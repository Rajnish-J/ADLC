# 0009: One GitHub App for sign-in and repository access

**Status:** accepted, 2026-12-25. Proposed 2026-12-22 ([#47](https://github.com/Rajnish-J/ADLC/issues/47)), from the research in
[#49](https://github.com/Rajnish-J/ADLC/issues/49), and accepted as GitHub sign-in
([#11](https://github.com/Rajnish-J/ADLC/issues/11)) and the GitHub provider core
([#40](https://github.com/Rajnish-J/ADLC/issues/40)) shipped. Connecting an installation is [not built yet](#not-built-yet).
Specs [#66](https://github.com/Rajnish-J/ADLC/issues/66) and [#71](https://github.com/Rajnish-J/ADLC/issues/71).

## Context

v2 uses GitHub in two ways. People sign in with their GitHub account, and the platform reads, syncs and commits to
repositories for them. GitHub offers three mechanisms: OAuth Apps, GitHub Apps and fine-grained personal access tokens.
They differ in permission granularity, token lifetime, organization controls and what we would have to store. The full
comparison, with GitHub's documentation as sources, is in the #49 research note,
[`docs/research/github-auth-and-token-strategy.md`](../research/github-auth-and-token-strategy.md).

The deciding facts:

- An OAuth App cannot read private code read-only: the only scope that covers it, `repo`, is full read and write.
- New organizations restrict OAuth Apps by default. GitHub Apps are installed by the organization owner on the
  repositories they pick.
- From 2027-01-05, newly registered apps of both kinds get only expiring user tokens, so refresh handling is needed
  either way.

## Decision

**Register one GitHub App, and use it for both sign-in and repository access.**

| Use | Token | Stored? |
| --- | --- | --- |
| Sign-in | User access token from the app's web flow, with `state` and PKCE `S256` | The access token is not. It reads `/user` and the verified primary email. Its refresh token is kept for commits, see the third row |
| Read and sync repositories | Installation token (1 hour), minted on demand with the app's JWT | No. Kept in memory only. |
| Commit and branch as the user | User access token (8 hours), refreshed from the stored refresh token | Only the refresh token, encrypted |
| Fallback (development, or an owner who will not install the app) | Fine-grained PAT, one owner per token | Yes, encrypted |
| Commit and branch as a user without the app | Fine-grained PAT of that user | Yes, encrypted |

- **Permissions:** Account → Email addresses (read), Repository → Metadata (read) and Contents (read and write).
  Nothing else until a feature needs it.
- **Added for CI and deployments** ([#194](https://github.com/Rajnish-J/ADLC/issues/194)): Repository → **Actions (read)** and
  **Deployments (read)**, and the events *Workflow run* and *Deployment status*. The platform never writes either. Each is
  asked for in a token of its own, because GitHub refuses a token as a whole when one right is missing. So an app without
  them still syncs, and the page says which right is missing. The owner of an installation has to accept new permissions
  at GitHub. A fine-grained PAT needs the same two, and cannot get webhooks: its page is up to a minute old.
- **Added for pull requests** ([#231](https://github.com/Rajnish-J/ADLC/issues/231)): Repository → **Pull requests (read and
  write)**, and the event *Pull request*.
  - The list is read with the connection of the organization, in a token that can read nothing else, and kept for a
    minute. So everybody in the project sees it, and an app without the permission works as before.
  - Opening, looking at one before a merge, and merging use the token of the person. GitHub then checks their rights and
    the rules of the branch, and shows who did it. The platform checks the role first: developers open, leads merge.
  - A merge names the commit that the person saw. GitHub refuses it when the branch has another one.
  - The checks are the runs of GitHub Actions, for which the platform has the right already. Other checks are only seen
    when GitHub refuses a merge because of them.
  - GitHub gives one answer, 405, for every reason why it does not merge. Only its words tell them apart
    (`whyNotMerged`). Words that the platform does not know are shown as they are.
  - When GitHub does not answer, the platform says that it may be done all the same, and does not try again.
- **Added for choosing a repository** ([#232](https://github.com/Rajnish-J/ADLC/issues/232)): no new permission.
  - An installation is listed with the token of the person (`/user/installations/<id>/repositories`), so GitHub itself
    answers with what both reach. What a stored PAT reaches is listed with that token, and its private repositories are
    left out unless the PAT is the person's own or their account reaches them too. The app only sees what it is installed
    on, so some that the person could open are left out. An address still links them.
  - GitHub cannot search in these lists. The API reads all pages (up to 10,000 repositories) and searches itself.
  - The zip of a branch needs *Contents (read)*, which the connection has. The API passes it on and keeps nothing.
- **Writes use the user's token.** GitHub then enforces the user's own repository rights and branch protection, and
  commits are attributed to the user. When refresh fails, the user re-authorizes. There is no fallback to the
  installation token for writes.
- **One connection for each person, in every client** ([#245](https://github.com/Rajnish-J/ADLC/issues/245)). `github_user_tokens` has one row for a user, and the web app and
  VS Code both show it. A change is told to both with the live event `account.changed`, which only that person gets.
  - **Signing in with GitHub connects it** ([#240](https://github.com/Rajnish-J/ADLC/issues/240)), and so does linking GitHub. There is no second consent.
  - **A person can save a fine-grained PAT instead** ([#242](https://github.com/Rajnish-J/ADLC/issues/242)), in the web app or in VS Code, which does not keep it. It is for
    repositories only and never signs anybody in. GitHub says whose it is before it is stored. It has to be the GitHub
    account that is linked, if one is, and nobody else's. Clients only see the login, the last 4 characters and the end date.
  - A PAT works without the app. It is not replaced by a later sign-in with GitHub: only the person takes it away.
  - When GitHub does not know a PAT any more, or its end date has passed, the person is asked to connect again. It stays in
    the list until then, so that they see why.
  - GitHub does not tell a PAT which installations of the app it reaches. So for such a person the list of repositories is
    what the installation reaches and the PAT reaches too.
- **Storage:** refresh tokens and PATs are encrypted with AES-256-GCM, with a random IV per value and a format prefix,
  under `REPO_CREDENTIAL_KEY`. Since [#136](https://github.com/Rajnish-J/ADLC/issues/136) the prefix is `v2:`. The table
  and the id of the row are authenticated with the value, so a value copied to another row does not decrypt. `v1:`
  values, which have no binding, are still read, and are written again as `v2:` when they are next used. Refresh tokens are single-use, so the new pair is stored in the same
  transaction and refreshes are serialized per user. The app private key lives in a secret store, or in an environment
  variable in development only.
- **One connection per GitHub owner:** one row per app installation (or per PAT), and a project's repository points at
  the connection for its owner.
- **Logs** redact anything that looks like a GitHub token (`gh[opusr]_…`, `github_pat_…`).
- Classic PATs are never accepted.

## Consequences

- No long-lived GitHub secret sits in the database on the main path. Only the user's rotating refresh token is stored.
- `GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET` become the GitHub App's credentials. `GITHUB_APP_ID` and
  `GITHUB_APP_PRIVATE_KEY` came with the provider core, and `GITHUB_WEBHOOK_SECRET` with the repository endpoints.
- The schema already follows this design ([#8](https://github.com/Rajnish-J/ADLC/issues/8), migration `0007`).
  `git_connections` rows have a `kind` (`app_installation` or `pat`), with `installation_id`, `account_type` and
  `repository_selection` for installations, and an encrypted credential only for PATs. Refresh tokens live encrypted in
  `github_user_tokens`, one row per user.
- Linking a repository is meant to be "install the app on the owner and pick the repository".
- Disconnecting deletes the stored refresh token. It does not revoke the grant at GitHub, which the user can do there.
- Key rotation is a background re-encrypt under a new prefix (`v2:`). A KMS adapter can wrap the key later without a
  schema change, which keeps the design cloud-agnostic.
- GitHub changes these rules often. Check lifetimes, install URLs and webhook events again before changing this
  integration. GitHub Enterprise Server is not covered.

## Not built yet

As of 2026-12-27:

- **Connecting an installation of the app.** The API can already read with installation tokens, but it does not accept an
  installation id from a person: nothing proves yet that the installation is theirs, and it would open another owner's
  private code. Until then, private repositories are connected with a fine-grained PAT, the fallback in the table above.
- **`GITHUB_APP_SLUG`,** which the link to the install page needs. It was planned but not added.

## Alternatives considered

- **OAuth App.** Simple sign-in, but repository access needs the full `repo` scope over everything the user can reach,
  and it is blocked by default in new organizations.
- **Fine-grained PATs only.** Narrow and simple, but the user creates and rotates one token per owner by hand, and
  organizations require approval by default. Kept as a fallback only.
- **A separate OAuth App for sign-in and a GitHub App for repositories.** Two registrations and two secret sets, with
  no benefit: a GitHub App already supports "Sign in with GitHub".
