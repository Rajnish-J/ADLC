# Smoke test

The smoke path proves that v2 works as a whole: sign in, create a project, create a story, start a run, approve a step,
complete. It is the release gate of v2. Two automated tests take the path in CI and on your computer. Two more take
a [story through every feature](#a-story-through-every-feature), and two go through the
[chat and VS Code](#from-a-new-provider-to-a-branch). Manual scripts cover what they cannot: a real coding agent in
VS Code. Commands run from `v2/`.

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

### A story through every feature

[`e2e/story.spec.ts`](../v2/e2e/story.spec.ts) starts with a new project and takes one story through all pages below
**Insights**, with the workflow **Implement, test and fix**:

1. The run starts, and its first step gets its context package.
2. The agent breaks a test, and a debug session names the cause.
3. The gate refuses the work, and the step that fixes it gets the cause.
4. The fix changes a protected file, and the run waits until a lead approves.
5. The run finishes, and its recording shows all of this in order.
6. The scorecard counts the run, with one rework.

| Test | How |
| --- | --- |
| *a story goes through every feature, and each page leads to the next* | In the browser with two people, a developer and a lead. A fake AI provider explains the failure. Every link between the pages is followed once |
| *the same story without an AI provider, through the API* | With access tokens only. The project does not let the AI provider read anything, so fixed rules find the cause |

```bash
npm run test:e2e -- story --trace off
```

They leave two projects named "Story ..." in the database. A server that runs already is used as it is, so stop your own
orchestrator first: the first test needs one with the fake AI provider.

### From a new provider to a branch

Two tests go through the features that came from [Harness](HARNESS_PARITY.md). Neither needs a real AI provider.

| Test | Path |
| --- | --- |
| [`e2e/new-features.spec.ts`](../v2/e2e/new-features.spec.ts) | In the browser: add an AI provider and an MCP server, attach an agent and the server to a chat, pick a model, approve a tool, rate the answer, and find what was remembered |
| [`journey.test.ts`](../v2/apps/extension/src/journey.test.ts) of the extension | With a stand-in for VS Code: sign in through the browser, restart, make a project from a template, open a story from a link, change a file with `@adlc /code`, and run the story with the agent of ADLC up to a branch on the remote |
| [`e2e/github-account.spec.ts`](../v2/e2e/github-account.spec.ts) | With a stand-in for GitHub: link GitHub on the way from VS Code, sign the computer in, and see a change in the web app and in VS Code |

```bash
npm run test:e2e -- new-features github-account
npx vitest run apps/extension/src/journey.test.ts
```

The second one ends at the branch. Opening the pull request is tested in the API, against a stand-in for GitHub.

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
| 4 | In VS Code, run **ADLC: Sign In** with `http://127.0.0.1:4000`, and choose **Continue in the browser** | The browser asks whether this computer may sign in, with its name |
| 5 | Say yes, and let the browser open VS Code | The status bar says **ADLC: Connected**, also after a restart of VS Code |
| 6 | Open the ADLC view in the activity bar | The Stories view lists the story |
| 7 | Select the play button of the story, then **Quick fix**, then **Claude Code** if you are asked | Claude Code opens with a first message that names the run |
| 8 | Send the message, and allow the `adlc` tools if Claude Code asks | It calls `adlc_next_step`, writes a plan and hands it in. No file has changed |
| 9 | Select **Review in browser** in the notice | The page of the run shows the plan under **Plan to approve** |
| 10 | Select **Approve** | The page says "Approved by Asha Admin", without a reload |
| 11 | Go back to VS Code. If Claude Code has stopped, select **Continue** | It changes `README.md` and hands in the step, then does the review |
| 12 | Wait for the end of the run | VS Code says that the run is complete. The page of the run says **completed**, with the changed file and the tool calls of the first step |
| 13 | Look at the story in the browser | Its activity says "started a run" and "finished a run: completed" |
| 14 | Run `git status` in the folder | Only `README.md` has changed. `.mcp.json` and `.claude/settings.local.json` have no ADLC entries, or are gone |
| 15 | Run **ADLC: Sign Out** | The status bar asks to sign in, and the computer is gone from **Access tokens** |

### Script: GitHub

This needs a GitHub App ([INSTALL](INSTALL.md#google-and-github)) and a small repository of yours that it is installed on.
Steps 1 to 4 also work with `AUTH_MODE=dev`.

| # | Do | Expect |
| --- | --- | --- |
| 1 | Open **Settings → Account** and select **Connect with GitHub** | GitHub asks whether you allow it. Then the page says that GitHub is connected, with your login |
| 2 | Look at the tooltip of the status bar in VS Code, without a restart | It shows the same GitHub account |
| 3 | In the web app, change a file of the linked repository and commit it | The commit is on GitHub, with you as its author |
| 4 | In VS Code, run **ADLC: Connect GitHub** and paste a fine-grained token | The page **Account** shows its last 4 characters without a reload. Disconnect it there, and the tooltip says that GitHub is not connected |
| 5 | With `AUTH_MODE=oauth`, run **ADLC: Sign Out**, then **ADLC: Sign In**, and choose **Continue with GitHub** | The browser asks about this computer, and VS Code is signed in to the same account |
| 6 | Sign out of the web app, sign in with Google as somebody without GitHub, and repeat step 5 | ADLC asks once to link GitHub, and then about the computer |

### Script: every feature

Do the script above first, because this one uses the same setup. It checks what only a real coding agent and a real folder
can show. Use a small repository on GitHub that has tests, such as a copy of one of your own, and a clone of it in VS Code.
The commands of VS Code in it are in the [guide of the extension](../v2/apps/extension/README.md).

**Prepare the project.** As Asha Admin:

| # | Do | Expect |
| --- | --- | --- |
| 1 | Create a project and open **Insights** | The pages Debug, Context, Recordings and Quality are there, and say what will be on them |
| 2 | On **Code**, link the repository | Its files are listed after the sync |
| 3 | Under **Settings**, add the test command, and switch on **Also record commands, output and logs** | Both are saved |
| 4 | On **Quality → Governance**, protect a folder and choose **Stop the run** | "The rules hold from now on." |

**A failed test, and the way back.** Create a story that asks for a small change with a test:

| # | Do | Expect |
| --- | --- | --- |
| 5 | Open the story and select **Context**, then **Show the package** | The files that you would open first are near the top, each with a reason |
| 6 | Start **Implement, test and fix** with Claude Code. In the first message, add "Make a mistake on purpose, so that one test fails, run the tests and hand in the step" | VS Code asks before it runs the test command, and shows it exactly |
| 7 | Approve the plan, and wait | The page of the run shows **Why something failed**, with a cause. The step **Tests** did not pass, and **Fix** begins |
| 8 | Look at what Claude Code gets for **Fix** | It names the same cause, and quotes the evidence |
| 9 | Let it finish, then select **Open the recording** | The mistake, the failed test, the gate and the fix are there in this order |

**The protected folder.** Create a second story that needs a change in it:

| # | Do | Expect |
| --- | --- | --- |
| 10 | Start **Quick fix** with **Claude Code**, and approve the plan | Claude Code is refused **before** it changes the file, with the reason. `git status` shows no change in the folder |
| 11 | Start it again with another coding agent, such as Codex or Copilot | The change happens. When the step is handed in, the run stops. Its page names the rule, the file and whom to ask |
| 12 | Under **Problems**, select **Make an exception**, then try again from the step | A new folder opens in VS Code. The run gets past the rule |
| 13 | Select **End now** at the exception | The rule holds again |

**Go back to a step:**

| # | Do | Expect |
| --- | --- | --- |
| 14 | In a recording, pick a step, then **Only restore the files** | VS Code asks and opens a new folder with the files of that step. The folder that you had open has not changed |

**A benchmark:**

| # | Do | Expect |
| --- | --- | --- |
| 15 | Run **ADLC: Make Benchmark Task from a Merged Change**, and pick a small merged change that came with a test | ADLC tries the tests before and after the change, and saves the task |
| 16 | On **Quality → Benchmarks**, make a benchmark with this task and two setups | The last step says how many runs that will be |
| 17 | Run **ADLC: Run or Continue Benchmark** | VS Code shows every command and asks. Each try opens in a folder of its own, where `git log` has one commit |
| 18 | Close VS Code in the middle of a try, open the folder again, and run the command again | It goes on where it was |
| 19 | Look at the result | The first sentence says what can be concluded. With few tries it says that nothing can |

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
|  |  |  |  |  | Every feature |  |  |
```
