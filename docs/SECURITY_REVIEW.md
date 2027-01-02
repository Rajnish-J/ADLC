# Security review

The review of v2 before launch ([#46](https://github.com/Rajnish-J/ADLC/issues/46)), done on 2026-12-27 on `develop` at
`bbde508`. It is a review of the code against [ADR 0006](adr/0006-identity-linking-and-session-model.md) and
[ADR 0009](adr/0009-github-integration.md), with the tests as evidence. It is not a penetration test, and sign-in was
not tried against the real Google and GitHub. The [threat model](THREAT_MODEL.md) explains what the controls are for.

**Result.** Nothing was found that lets someone in without an account, or gives a member the rights of another. Ten
gaps are fixed by now. Five are open as issues, none of them a known way in.

## What was checked

Paths are below `v2/`.

| Area | What holds | Code | Tests |
| --- | --- | --- | --- |
| OAuth state and PKCE | Random `state` and PKCE `S256` for both providers. The callback works once, within 10 minutes, for the provider that started it. The redirect address comes from `WEB_URL`, never from the request | `apps/web/src/server/auth/oauthFlow.ts` | `google.test.ts`, `github.test.ts` |
| Google ID token | Signature, issuer, audience and expiry are checked, and `email_verified` must be true | `google.ts` | `google.test.ts` |
| Cookie flags | `__Host-`, `HttpOnly`, `Secure`, `SameSite=Lax`, no `Domain`. The session cookie is encrypted (A256GCM). Only local http outside production drops `Secure` | `cookies.ts`, `sessionCookie.ts` | `session.test.ts`, `google.test.ts` |
| CSRF | One check covers every request that is not GET, HEAD or OPTIONS, compared with `WEB_URL` and never with `Host`. Sign-out is a POST. The API reads no cookies | `apps/web/src/proxy.ts` | `proxy.test.ts`, `session.test.ts` |
| Session rotation | A sign-in makes a new session and ends the one the browser had. Only the SHA-256 is stored. Expiry is 7 days idle and 30 at most. **Gap:** finding 1 | `apps/api/src/auth/sessions.ts` | `sessions.db.test.ts` |
| Access token hashing | 32 random bytes, only the SHA-256 is stored, shown once. A fast hash is right here, because the token cannot be guessed. Creating one needs a sign-in from the last 10 minutes | `apps/api/src/auth/tokens.ts` | `tokens.db.test.ts` |
| Repository token encryption | AES-256-GCM, a random IV for each value, a fixed tag length and a version prefix. `REPO_CREDENTIAL_KEY` must be exactly 32 bytes, so a passphrase is refused. The API never returns a token, not even encrypted | `apps/api/src/repos/cipher.ts`, `connections.ts` | `cipher.test.ts`, `connections.db.test.ts` |
| MCP binding | `127.0.0.1` only, a random port, a secret for each agent, `Origin` refused and `Host` checked. It stops with the last agent | `apps/extension/src/mcp/server.ts` | `server.test.ts` |
| Service to service | Ed25519 tokens with one audience for each purpose, and a shared token compared in constant time | `internalToken.ts`, `internalRoutes.ts`, `services/orchestrator/app/security.py` | `internalToken.test.ts`, `test_security.py` |
| Secrets in the repository | gitleaks over all 237 commits: eight matches, all made-up tokens in tests | `.gitleaks.toml` | CI, `Secret scan` |
| Dependencies | One high advisory in npm (finding 7), none in Python | `package-lock.json`, `uv.lock` | CI, `Dependency audit` |

v1 kept its repository tokens under the same name, `REPO_CREDENTIAL_KEY`. v2 takes over no data from v1, so use a new
key.

## The features of Harness

Reviewed on 2027-01-01 for [#236](https://github.com/Rajnish-J/ADLC/issues/236), on the branch of [#212](https://github.com/Rajnish-J/ADLC/issues/212). Again a review of the code and its tests against
[ADR 0015](adr/0015-coding-agent-in-vs-code.md) to [ADR 0018](adr/0018-stored-values-of-variables.md), not a penetration test.
AI providers, MCP servers, GitHub and VS Code were stand-ins. **Result:** no open finding. What stays is under
[accepted risks](#accepted-risks).

| Boundary | What holds | Code | Tests |
| --- | --- | --- | --- |
| Keys of AI providers | Only organization admins who are signed in to the web app. Encrypted, bound to the row, in no answer, error or audit entry | `apps/api/src/ai/providers.ts` | `providers.db.test.ts` |
| Addresses that a person or a model chooses | One guard for providers, MCP servers and web pages. It connects to the address that it checked, checks each redirect, and takes no key along to another host | `apps/api/src/net/` | `net.test.ts`, `web.test.ts` |
| MCP servers | Credentials as above. The platform never starts a local command. VS Code asks for the exact command, in a trusted folder | `apps/api/src/mcp/`, `apps/extension/src/mcp/` | `servers.db.test.ts`, `connections.test.ts` |
| Web access | Off until an organization admin switches it on. Text is marked as data, and a change still needs a yes | `apps/api/src/web/` | `web.db.test.ts`, `web.test.ts` |
| Attaching, modes and choosing tools | Access and switches are checked for each message, and again before each call. Choosing only leaves tools out | `apps/api/src/chat/` | `attached.db.test.ts`, `selection.db.test.ts` |
| Personal memory | Only its person reads it, whatever the role of someone else. Text that looks like a secret is refused | `apps/api/src/memory/personal.ts` | `personal.db.test.ts` |
| Code to an AI provider | Needs the role to edit code and the switch `codeToAi`, checked for each request | `apps/api/src/ai/codingAgent.ts` | `codingAgent.db.test.ts` |
| Files and commands of the agent | One guard for every path. Each change and command needs a yes. No push, reset or force | `apps/extension/src/agent/` | `paths.test.ts`, `files.test.ts`, `commands.test.ts`, `git.test.ts` |
| Pull requests | Done with the token of the person. Opening needs a developer, merging a lead. The merge names the commit that the person saw | `apps/api/src/repos/` | `pullRequests.db.test.ts` |
| Stored values of variables | A secret one never goes to the web app. Only one file of the API can decrypt them | `apps/api/src/environments/variables.ts` | `variables.db.test.ts` |
| Sign-in of VS Code | The link holds a code that works once, for 5 minutes, and only with a secret of the window that asked. Hashes are stored | `apps/api/src/auth/computers.ts` | `computers.db.test.ts` |
| Linking sign-in accounts ([#241](https://github.com/Rajnish-J/ADLC/issues/241)) | Only the session that started it, within 10 minutes of a sign-in. Never an account or an address of somebody else, and never the last one off. The session gets a new id. Access tokens cannot do it | `apps/api/src/auth/identities.ts`, `apps/web/src/server/auth/linkAccount.ts` | `identities.db.test.ts`, `linkAccount.test.ts` |
| GitHub at the sign-in ([#240](https://github.com/Rajnish-J/ADLC/issues/240)) | The API trades the code, so no token of GitHub reaches the web app. Only the refresh token is stored, encrypted for its row | `apps/api/src/auth/github.ts`, `apps/api/src/repos/userTokens.ts` | `githubSignIn.db.test.ts` |
| A person's own GitHub token ([#242](https://github.com/Rajnish-J/ADLC/issues/242)) | Fine-grained only, checked at GitHub, encrypted, never sent back and not kept in VS Code. It signs nobody in | `apps/api/src/repos/userTokens.ts`, `apps/extension/src/connectGitHub.ts` | `commit.db.test.ts`, `extension.test.ts` |
| Links into VS Code | They only name things. One for another platform is refused. Nothing is cloned or started before a yes | `apps/extension/src/open/` | `open.test.ts`, `repository.test.ts` |

## Fixed findings

| # | Severity | Finding | Fix |
| --- | --- | --- | --- |
| 1 | Medium | Changing someone's organization role left their sessions open, against ADR 0006. The new role did apply at once | All of their sessions end in the same transaction. Access tokens stay, with the new role |
| 2 | Medium | "Connect GitHub" could be finished in another session than the one that started it. On a shared browser, the next person could have got the first one's GitHub account | The flow is tied to the session |
| 3 | Medium | `ORCHESTRATOR_TOKEN` could be a single character | With `NODE_ENV=production`, both services need at least 32 |
| 4 | Low | The orchestrator described all its routes at `/docs`, `/redoc` and `/openapi.json` without a token | Switched off |
| 5 | Low | The web app sent no `X-Content-Type-Options`, `Referrer-Policy` or `Strict-Transport-Security`, and named its framework | Added, and the name removed |
| 6 | Low | git, and the programs it starts, inherited every secret of the API | The secrets are taken out. A test reads their names from `.env.example`, so a new one cannot be forgotten |
| 7 | Low here (the advisory says high) | `dompurify` 3.4.17, which `monaco-editor` needs, has two ways around `SAFE_FOR_TEMPLATES` | Overridden with 3.5.2, see below |
| 8 | Low | CI looked for neither vulnerable packages nor secrets | `security.yml` |
| 9 | Medium | Nothing enforced the checks on `develop` and `main`, and Dependabot security updates were off ([#138](https://github.com/Rajnish-J/ADLC/issues/138)) | A [ruleset](DEPLOYMENT.md#branch-protection) that nobody can bypass, and Dependabot switched on |
| 10 | Medium | Nothing limited how often the API, sign-in and chat can be called ([#132](https://github.com/Rajnish-J/ADLC/issues/132)) | [Limits](DEPLOYMENT.md#request-limits) per person in the API, and per address for bad tokens and webhooks. The [reverse proxy](DEPLOYMENT.md#reverse-proxy) limits sign-in |
| 11 | Low | No policy for scripts in the web app ([#133](https://github.com/Rajnish-J/ADLC/issues/133)) | A full Content-Security-Policy with a new nonce for each request: scripts run only with it (`strict-dynamic`, no `unsafe-inline`), and `object-src 'none'`, `base-uri 'none'` and `form-action 'self'` |
| 12 | Low | The runs of a person who loses access stopped, but were not cancelled ([#134](https://github.com/Rajnish-J/ADLC/issues/134)) | Removing a member, a role that may not run workflows, or losing org admin cancels their open runs where they lost access, with the reason in the audit log. Signing out everywhere does not |
| 13 | Low | Nobody was told when an access token was created or an account was linked ([#135](https://github.com/Rajnish-J/ADLC/issues/135)) | A notification in the web app, under the bell, with what happened and when, never the token |
| 14 | Low | Encrypted GitHub tokens were not bound to their row ([#136](https://github.com/Rajnish-J/ADLC/issues/136)) | A `v2:` envelope that authenticates the table and the row id with the value. `v1:` is read and written again as `v2:` |
| 15 | Low | `ci.yml` named its actions by tag ([#137](https://github.com/Rajnish-J/ADLC/issues/137)) | Every workflow pins its actions to a commit, a test checks it, and Dependabot proposes updates |

## Open findings

None. Findings 11 to 15 were fixed in [#145](https://github.com/Rajnish-J/ADLC/pull/145).

Before the first production deployment, set up the [reverse proxy](DEPLOYMENT.md#reverse-proxy) of finding 10. Only the
proxy limits sign-in.

## Accepted risks

- **Monaco brings its own DOMPurify.** The editor runs a copy of 3.4.17 inside its package, which the override in finding
  7 does not replace. The advisories need the option `SAFE_FOR_TEMPLATES`, which Monaco does not set. Take the next
  Monaco release that updates the copy, and then remove the override.
- **Development tools with low and moderate advisories.** `esbuild` 0.18 through `drizzle-kit`, and `katex` through
  `markdownlint-cli2`. Neither is part of what runs in production, and the affected uses (the development server of
  esbuild, showing untrusted formulas) do not occur here. The CI gate starts at high.
- **A program of the same user can read the secret of a run** in the settings of the coding agent. Such a program can
  already do everything that the person can.
- **A command that a person allowed can do everything that the person can** ([#228](https://github.com/Rajnish-J/ADLC/issues/228)). The agent refuses words such as
  `push`, but that is help against mistakes and no wall. Read a command before the yes.
- **A computer stays signed in until somebody removes it** ([#237](https://github.com/Rajnish-J/ADLC/issues/237)). The owner decided that. A computer that was not used for
  90 days is marked.
- **A program with the access token of a developer can ask for stored values** ([#234](https://github.com/Rajnish-J/ADLC/issues/234)), because it can say that it is the
  extension. Each fetch is in the audit log. Keep values of production somewhere else.
- **The ZIP of a branch has every committed file** ([#232](https://github.com/Rajnish-J/ADLC/issues/232)), also one that the **Code** page hides because it may hold
  secrets. Every member of the project can download it, also without access at GitHub.
- **Text from outside can mislead a model.** It is marked as data and cannot skip a yes, but the answer can still be wrong.
- **When the API cannot be reached at sign-out,** the browser forgets the session, but the row stays until it expires.

## Built later, so not reviewed

ADR 0006 also covers deleting an account, which does not exist yet. When it is built, it must revoke sessions
(`revokeUserSessions`) and refuse access tokens.
