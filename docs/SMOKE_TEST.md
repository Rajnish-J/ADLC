# Smoke test

The smoke path proves that v2 works as a whole: sign in, create a project, create a story, start a run, approve a step,
complete. It is the release gate of v2. Two automated tests take the path in CI and on your computer. A manual script
covers what they cannot: a real coding agent in VS Code. Commands run from `v2/`.

## Automated

| Test | Path |
| --- | --- |
| [`e2e/smoke-web.spec.ts`](../v2/e2e/smoke-web.spec.ts) | A person in the browser, from sign-in to a story that is done |
| [`e2e/smoke-api.spec.ts`](../v2/e2e/smoke-api.spec.ts) | A client with an access token, against the real API and orchestrator |

The web app has no button that starts a run, so both tests play a VS Code window for that part: they start and claim the run and hand
in its steps with the API client of the extension. No coding agent and no AI provider is involved. They use the built-in
workflow **Quick fix**, which has no quality gate.

```bash
npx playwright install chromium   # once
npm run db:migrate && npm run db:seed
npm run test:smoke
```

You need the [settings](INSTALL.md) for signing in with `AUTH_MODE=dev`, `uv`, and the hosted database in
`DATABASE_URL`. The command starts the servers itself, and uses those that already run. Each test leaves one project named
"Smoke ..." in the database, because projects cannot be deleted.

In CI, the `Browser` job runs both with the other browser tests, against its own Postgres.

### When it fails

| What | Where |
| --- | --- |
| Screenshot of the page | `test-results/<test>/test-failed-1.png` |
| Trace with every step and request | `test-results/<test>/trace.zip`, open it with `npx playwright show-trace <file>` |
| Output of the API, orchestrator, web app and fake AI | `test-results/logs/` |

A server that ran before the tests started has no log there. The next run empties the folder. In CI, all of it is in the
`playwright-report` artifact of the run, for 7 days, also when a test passed only on its second try.

If the orchestrator does not start on Windows, read `test-results/logs/orchestrator.log`. "An Application Control policy
has blocked this file" means that Smart App Control blocks the PostgreSQL client library that comes with its database
driver. The driver also works with the library of an installed [PostgreSQL](https://www.postgresql.org/download/windows/).
Put its `bin` folder on `PATH`, in the same PowerShell window:

```powershell
$env:PATH = "C:\Program Files\PostgreSQL\17\bin;$env:PATH"
npm run test:smoke
```

Only the library is used, not the server that is installed with it: the tests still use the database in `DATABASE_URL`.
Smart App Control stays on. If it blocks this library too, use CI.

## Manual: a coding agent in VS Code

Do this before a release, and after a change to the extension or the orchestrator. It takes a real coding agent, which
uses its own account.

### Prepare

1. Start the three services, each in its own terminal: `npm run dev:api`, `npm run dev:orchestrator`, `npm run dev:web`.
2. Build and install the extension: `npm run package:extension`, then
   `code --install-extension apps/extension/adlc-extension-<version>.vsix`.
3. Make an empty folder with a `README.md`, run `git init` in it, and commit the file. The agent will work here. Do not use
   a repository you care about.
4. Open the folder in VS Code, trust it, and have the Claude Code extension installed and signed in.

### Script

| # | Do | Expect |
| --- | --- | --- |
| 1 | Open `http://localhost:3000` and select **Continue as Asha Admin** | The dashboard |
| 2 | Create a project, and in it a story "Add a greeting" with the criterion "README.md says hello" | The story is on the board, in Draft |
| 3 | Open the story, select **Mark ready**, then **Pick up** | It is in progress and assigned to Asha Admin |
| 4 | Under **Settings → Access tokens**, create a token and copy it | The token is shown once |
| 5 | In VS Code, run **ADLC: Sign In** with `http://127.0.0.1:4000` and the token | The status bar says **ADLC: Connected** |
| 6 | Open the ADLC view in the activity bar | The Stories view lists the story |
| 7 | Select the play button of the story, then **Quick fix**, then **Claude Code** if you are asked | Claude Code opens with a first message that names the run |
| 8 | Send the message, and allow the `adlc` tools if Claude Code asks | It calls `adlc_next_step`, writes a plan and hands it in. No file has changed |
| 9 | Select **Review in browser** in the notice | The page of the run shows the plan under **Plan to approve** |
| 10 | Select **Approve** | The page says "Approved by Asha Admin", without a reload |
| 11 | Go back to VS Code. If Claude Code has stopped, select **Continue** | It changes `README.md` and hands in the step, then does the review |
| 12 | Wait for the end of the run | VS Code says that the run is complete. The page of the run says **completed**, with the changed file and the tool calls of the first step |
| 13 | Look at the story in the browser | Its activity says "started a run" and "finished a run: completed" |
| 14 | Run `git status` in the folder | Only `README.md` has changed. `.mcp.json` and `.claude/settings.local.json` have no ADLC entries, or are gone |
| 15 | Run **ADLC: Sign Out** | The status bar asks to sign in, and the token is gone from **Access tokens** |

### Variant: step files

Agents without the MCP tools get their steps as files. Repeat steps 7 to 14 with a second story and Cline, Roo Code, Kilo
Code, Continue or Gemini Code Assist. The first message is copied, so paste it. It names a file in `.adlc/runs/`, and the
agent writes its plan and result next to it. Tool calls are not counted, and changed files are only what the agent names.

### If a step fails

Write down the number of the step, the versions of VS Code, the extension and the coding agent, and the id of the run,
which is the last part of its address. Keep a screenshot, the output of the three terminals, and the contents of
`.adlc/runs/`. Take out tokens and the database URL before you share anything.

### Record

Copy this into the release issue:

```markdown
| Date | Commit | System | VS Code | Coding agent | Variant | Result | Failed step |
| --- | --- | --- | --- | --- | --- | --- | --- |
|  |  |  |  |  | MCP |  |  |
|  |  |  |  |  | Step files |  |  |
```
