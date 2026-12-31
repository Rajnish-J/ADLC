# Extension skeleton and platform PAT sign-in

## Overview

The VS Code extension can now sign in to the platform with a personal access token (PAT), show the connection in the
status bar, open the web app, and be packaged as a VSIX. It uses no Microsoft or Azure sign-in. Discovery (#43) and
governed runs (#44) build on this connection.

- Sub-issue: [#42 Extension skeleton and platform PAT sign-in](https://github.com/Rajnish-J/ADLC/issues/42)
- Parent spec: [#72 VS Code extension](https://github.com/Rajnish-J/ADLC/issues/72). This work covers **only #42**.
- Branch: [`feat/extension-pat-sign-in`](https://github.com/Rajnish-J/ADLC/tree/7fbea6714e45420aedb7ce869621f92872f0f49e)

## What was built

### #42 Extension skeleton and platform PAT sign-in (`f4fa6bc`)

**Commands**

| Command | Id | What it does |
|---|---|---|
| ADLC: Sign In | `adlc.signIn` | Asks for the platform URL and the token. Stores them only after the API accepted them |
| ADLC: Sign Out | `adlc.signOut` | Revokes the token with `DELETE /api/v1/tokens/current`, then forgets it. If the API cannot be reached, it still forgets the token and warns that the token keeps working |
| ADLC: Open Web App | `adlc.openWeb` | Opens the web app. Offers to sign in when nobody is |

**Connection states**

```mermaid
stateDiagram-v2
  [*] --> Connecting
  Connecting --> SignedOut: nothing stored
  Connecting --> Connected: token accepted
  Connecting --> Offline: no answer
  Connecting --> Refused: 401
  SignedOut --> Connected: sign in
  Offline --> Connected: retry
  Offline --> Refused: 401
  Connected --> Offline: no answer
  Connected --> Refused: 401
  Refused --> Connected: sign in
  Connected --> SignedOut: sign out
```

- The connection is checked at the start and when the window gets the focus, at most once a minute. Only while offline
  does it retry on a timer, every 60 seconds.
- Signing in or out in one window changes the others too, through the change event of the secret storage.
- An answer about a sign-in that has since been replaced or removed is ignored.

**API**

`GET /api/v1/platform` answers `{ "webUrl": "..." }`, which is `WEB_URL`. It needs a signed-in caller and changes
nothing. The extension knows only the address of the API, so this is how it finds the web app.

## Files changed

| Area | Files |
|---|---|
| Extension | `v2/apps/extension/src/extension.ts`, `commands.ts`, `statusBar.ts`, `platform/client.ts`, `platform/credentials.ts`, `platform/connection.ts` |
| Packaging | `v2/apps/extension/package.json`, `.vscodeignore`, `README.md`, `v2/package.json` (`package:extension`) |
| Contracts | `v2/packages/contracts/src/platform.ts`, `index.ts`, `docs/api/contracts.md` (generated) |
| API | `v2/apps/api/src/platform/routes.ts`, `app.ts` |
| Tests | `*.test.ts` beside the extension's files, `src/testing/` (a fake `vscode` module and a small local platform), `platform.db.test.ts`, `v2/tests/extension-auth.test.ts`, `v2/vitest.config.ts` (puts the fake `vscode` in place) |

## Architecture and decisions

`client.ts`, `credentials.ts` and `connection.ts` do not import `vscode`, so they are tested without VS Code.
`commands.ts`, `statusBar.ts` and `extension.ts` are the thin layer on top.

Made by the author:

- **The platform URL is the address of the API.** The web app accepts only its own cookie. Letting it forward tokens
  would change its proxy, its same-origin check and
  [ADR 0006](../../adr/0006-identity-linking-and-session-model.md). Asking for a second address was the other
  alternative.
- **`@vscode/vsce` runs through `npx` at an exact version.** It depends on `@azure/identity`, for publishing to the
  marketplace. As a dev dependency it would bring Azure packages into the lockfile.
- **Signing out revokes the token.** Anything else that uses the same token stops working too.
- `extension.test.ts` now passes a context to `activate()`. Its two assertions are unchanged.

Made during implementation:

- **There is no setting for the URL.** The URL, the web address and the token are one entry in VS Code's secret storage.
  A repository can carry VS Code settings, and could otherwise send the token to another server.
- **`https` is required**, except for addresses on the same computer. Redirects are refused, so the token goes only to
  the address the person entered.
- Requests carry `x-adlc-client: extension`, so audit entries name the extension.

## How to run and use it

Commands run in `v2/`. The API needs its [environment](../../INSTALL.md), and the extension adds no variable.

1. `npm run dev:api` and `npm run dev:web`.
2. In the web app, create a token under **Settings → Access tokens**.
3. `npm run package:extension`, then `code --install-extension apps/extension/adlc-extension-0.1.0.vsix`.
4. Run **ADLC: Sign In**. Enter `http://127.0.0.1:4000`, then the token.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #42 | TypeScript extension with esbuild and VSIX packaging | `esbuild.mjs`, `package.json`, `.vscodeignore` | `npm run package:extension` makes a VSIX with only the bundle, manifest and readme. It installs in an isolated VS Code profile | Done |
| 2 | #42 | Sign in with platform URL + PAT; show connection state in the status bar | `commands.ts`, `connection.ts`, `statusBar.ts` | `extension.test.ts` "sign in", `statusBar.test.ts` (all five states), `client.test.ts` | Done |
| 3 | #42 | Commands: sign in, sign out, open web | `commands.ts` | `extension.test.ts`, including "registers every command of the manifest, and no other"; all three were registered in a real VS Code window | Done |
| 4 | #42 | All Microsoft/Entra/Foundry auth code is deleted, not disabled | Removed with the v1 code (`ac4b2a8`) | `extension-auth.test.ts`, `no-azure.test.ts` | Done |
| 5 | #42 | Tests cover token storage and connection state | | `credentials.test.ts`, `connection.test.ts` | Done |
| 6 | #72 | Sign in with a platform PAT, not Microsoft or Azure | As 2 and 4 | As 2 and 4 | Done |
| 7 | #72 | Discovery reads the documented project files | | Waits for #43 | Open |
| 8 | #72 | A governed run hands steps to the right harness | | Waits for #44 | Open |
| 9 | #72 | MCP server binds loopback only | | Waits for #44 | Open |

## Test report

Run in `v2/` on Windows, against the hosted development Postgres.

| Command | Result |
|---|---|
| `npm run lint` | pass (37s) |
| `npm run typecheck`, run per package | pass |
| `npm test` | pass: 95 files, 1439 tests (29s) |
| `npm run build` | pass (16s) |
| `npm run package:extension` | pass: a VSIX with the bundle, manifest and readme |
| `npm run test:db`, in two shards | 484 of 485 passed. The one that failed, in `events.db.test.ts`, passed when that file ran alone |
| `npm run docs:api:check`, `docs:lint`, `rbac:check` | pass |
| ruff, ruff format, mypy | pass |
| `pytest`, in two halves | pass: 447 tests |
| Browser tests, on a new database and with the one retry CI allows | pass: 8 tests, one of them on its retry |

Three existing tests were unsteady. This work changes none of the code they cover:

- `events.db.test.ts` waits one second for each event. That is sometimes too short for a hosted database under load.
- `catalog-memory.spec.ts` can see "No skills yet" twice while the page is still streaming, and then fails.
- `projects.spec.ts` fails on a development database with many leftover projects from earlier browser runs. The dashboard
  shows only the first projects by name, and "Demo Project" is no longer one of them.

The CI link check (`lychee`) is not installed locally; CI runs it on the pull request.

New or changed tests:

- `client.test.ts`: the headers, who the token belongs to, revoking, no answer, a timeout, a redirect that is not
  followed, and what each kind of refusal says.
- `credentials.test.ts`: which addresses and tokens are accepted, and that an unusable entry counts as signed out.
- `connection.test.ts`: every state, retrying, two windows, and late answers.
- `statusBar.test.ts`: the text, the click and the warning color of each state.
- `extension.test.ts`: the three commands from start to end against a local HTTP server, including closed prompts,
  trying again, signing out while the platform is down, and that the token is never shown or kept elsewhere.
- `platform.db.test.ts`: `GET /platform` with a token, and 401 without one.
- `extension-auth.test.ts`: no Microsoft, Entra, Foundry or Azure sign-in in the extension.

Checked by hand:

- The built extension activated in a separate VS Code 1.151 window, with its three commands.
- The client signed in to a real API on a temporary database, read the web address and revoked its token. The API then
  refused the token, and the audit entry named the client `extension`.
- **Not checked:** nobody has gone through the prompts or looked at the status bar in VS Code itself.

## Known limitations and follow-ups

- CI builds the bundle but does not package the VSIX.
- `npx` pins the version of `vsce`, not of the packages it depends on, and needs the network the first time.
- Signing in with a new token does not revoke the one before. Sign out first, or revoke it in the web app.
- The extension does not say when a token is about to expire.
- Discovery is [#43](https://github.com/Rajnish-J/ADLC/issues/43). Governed runs, the MCP server and the views are
  [#44](https://github.com/Rajnish-J/ADLC/issues/44).
