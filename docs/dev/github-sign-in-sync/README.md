# GitHub sign-in in VS Code, and one GitHub account in both places

## Overview

People sign in to VS Code with GitHub or with an access token of ADLC. The web app and VS Code share one ADLC account with one
GitHub connection. Somebody who uses Google in the web app links GitHub once.

- Spec: [#245](https://github.com/Rajnish-J/ADLC/issues/245)
- Sub-issues: [#240](https://github.com/Rajnish-J/ADLC/issues/240), [#241](https://github.com/Rajnish-J/ADLC/issues/241), [#242](https://github.com/Rajnish-J/ADLC/issues/242), [#243](https://github.com/Rajnish-J/ADLC/issues/243), [#244](https://github.com/Rajnish-J/ADLC/issues/244)
- Branch: [`feat/github-sign-in-sync`](https://github.com/Rajnish-J/ADLC/tree/feat/github-sign-in-sync), into `feat/harness-port`
- Decisions: [ADR 0006](../../adr/0006-identity-linking-and-session-model.md) for accounts, [ADR 0009](../../adr/0009-github-integration.md) for GitHub

## What was built

| Issue | Part | Where (below `v2/`) |
| --- | --- | --- |
| [#240](https://github.com/Rajnish-J/ADLC/issues/240) | The API trades the code of GitHub, and a sign-in also connects GitHub | `apps/api/src/auth/github.ts`, `apps/api/src/repos/userTokens.ts` |
| [#241](https://github.com/Rajnish-J/ADLC/issues/241) | Link and unlink Google and GitHub, with the card **Sign-in accounts** | `apps/api/src/auth/identities.ts`, `apps/web/src/server/auth/linkAccount.ts` |
| [#242](https://github.com/Rajnish-J/ADLC/issues/242) | A person's own fine-grained GitHub token, for repositories only | `apps/api/src/repos/userTokens.ts`, `git.ts`, `choices.ts` |
| [#243](https://github.com/Rajnish-J/ADLC/issues/243) | The choices in VS Code, the question on `/connect`, and **ADLC: Connect GitHub** | `apps/extension/src/commands.ts`, `connectGitHub.ts`, `apps/web/src/app/(app)/connect/` |
| [#244](https://github.com/Rajnish-J/ADLC/issues/244) | The live event `account.changed`, and a browser test of the whole flow | `apps/api/src/events/`, `e2e/github-account.spec.ts` |

Migrations: `0041_identity_unlinked` and `0042_personal_github_tokens`. Rows from before stay valid.

## How a sign-in from VS Code goes

```mermaid
sequenceDiagram
  participant V as VS Code
  participant W as Web app
  participant G as GitHub
  participant A as API
  V->>A: GET /sign-in
  A-->>V: web address and the ways it has
  V->>W: /connect with the name, a hash and method=github
  alt nobody is signed in
    W->>G: sign in, or Google first
    G-->>W: code
    W->>A: the code, which the API trades
  end
  alt the account has no GitHub
    W->>G: Link GitHub
    G-->>W: code
    W->>A: link it, and keep what renews the token
  end
  W->>A: the person says yes to the computer
  A-->>W: a code that works once
  W->>V: vscode:// link with the code
  V->>A: the code and the secret of the window
  A-->>V: the access token of this computer
```

## Good to know

- Linking and the yes to the computer are two clicks. Reading a page must not change anything.
- The GitHub sign-in of VS Code itself is not used. ADLC could not tell for which app such a token was made.
- A token that the person saved is never replaced by a sign-in. Only they take it away.
- Older extensions ignore the new field of `GET /sign-in`. With an older server, VS Code uses the browser as before.
- Two accounts that already exist are not merged.

## Tests

| What | Where |
| --- | --- |
| Rules of linking, two at once, and the last account | `identities.db.test.ts` |
| A sign-in with GitHub, also without a vault | `githubSignIn.db.test.ts` |
| A person's token: stored encrypted, never returned, used for commits | `commit.db.test.ts`, `choices.db.test.ts` |
| The choices in VS Code, a pasted token, older servers | `extension.test.ts` |
| What `/connect` asks | `githubFirst.test.ts` |
| Only the person hears of a change | `events.db.test.ts` |
| The whole flow in a browser, with a stand-in for GitHub | `e2e/github-account.spec.ts` |

A try with a real GitHub App is done by hand: [the script](../../SMOKE_TEST.md#script-github).
