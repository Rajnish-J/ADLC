# Use ADLC v2

This covers the day-to-day work on a development copy: running the services, taking a story through a run, the pages below
**Insights**, the demo data, changing the schema and the contracts, and running the checks. Set up the copy with [INSTALL](INSTALL.md) first. Every
command runs from `v2/` unless the text says otherwise.

## Run the services

The database is the hosted Postgres in `DATABASE_URL` ([INSTALL](INSTALL.md)), so there is nothing to start for it. Start
each service in its own terminal:

| Command                    | Service                | Address                 | What it does                                                                                                                                                  |
| -------------------------- | ---------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run dev:api`          | API gateway (Fastify)  | `http://127.0.0.1:4000` | Everything the web app and the extension use, under `/api/v1`, with live events at `/api/v1/events`. `GET /healthz` reports the database and the orchestrator |
| `npm run dev:orchestrator` | Orchestrator (FastAPI) | `http://127.0.0.1:4100` | Drives workflow runs and writes the catalog. Only the API calls it. `GET /health` says that it is up                                                          |
| `npm run dev:web`          | Web app (Next.js)      | `http://localhost:3000` | The user interface. Needs the API and, to sign in, the [sign-in settings](INSTALL.md#sign-in)                                                                 |

`dev:api` and `dev:web` build the shared packages first and reload when the code changes. `dev:orchestrator` runs
uvicorn with `--reload`. Each service checks its environment before it starts and lists anything missing
([ADR 0005](adr/0005-environment-loading.md)). On startup each service also logs which optional features are not
configured.

What stays off without its settings:

| Without               | You cannot                                                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The orchestrator      | Start or continue runs, or change agents, skills and workflows. Those answer 503 or 502                                                                                           |
| The `AI_*` variables  | Pass a quality gate, or chat unless an organization admin added an AI provider. Memory search uses keywords only                                                                  |
| `REPO_CREDENTIAL_KEY` | Save a GitHub token or authorization, so only public repositories can be read, and nobody can commit. Add an AI provider, a key for web search, or an MCP server with credentials |
| `GITHUB_CLIENT_*`     | Sign in with GitHub, or link it. To commit, save a GitHub token of your own instead                                                                                                                                             |

### See what is set up

Organization admins find **Settings → Status** in the web app. For the database, the orchestrator, sign-in, the vault, the AI
provider, embeddings, the GitHub App and its webhooks it says whether each works, is set up, does not answer or is
missing, what does not work without it, and which settings it needs. **Set up** means that the settings are there but
nothing was tried. The page also lists the [request limits](DEPLOYMENT.md#request-limits) in use. It never shows a value of
a setting, and not why a part fails, because the reason can hold an address or a key.

The page needs the database. When that is down, ask `GET /healthz` at the API instead.

### Web app

| Page                    | What it is for                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Dashboard, Work items   | Your stories, tasks and recent runs, across projects                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Projects                | A home for each project, with its board, workflows, agents, skills, memory, code, members, activity and settings. The list can be shown as cards or as a table, which can be sorted and lets you pick the columns. The browser remembers the choice                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Workflows, in a project | Edit a workflow on a canvas, follow its runs, and approve or reject what a run asks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| Insights, in a project  | **Debug** shows why a test failed in a run, with the evidence, and which tests are flaky (see [find out why a test failed](#find-out-why-a-test-failed)). **Context** shows what a coding agent knows before it starts (see [what an agent knows](#see-what-an-agent-knows)). **Recordings** plays a run back, compares two and tries again from a step (see [look back at a run](#look-back-at-a-run)). **Quality** shows leads and owners how good each coding agent is on your own runs (_Scorecards_), and compares two setups on the same tasks (_Benchmarks_, see [compare coding agents](#compare-coding-agents)). It shows everyone the rules that runs have to keep, what was found and which exceptions hold (_Governance_, see [set rules](#set-rules-for-runs)), and which coding agents may work in the project. **Environments** shows what the project needs, your computers, and the state of CI and deployments (see [check the computer](#check-the-computer-before-a-run)) |
| Code                    | Browse and edit the files of a linked GitHub repository, save drafts, commit, create branches, and open and merge pull requests                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Chat                    | Assistants that answer questions and prepare changes. A change happens only after you approve it. The model can be picked for each chat, with its size and price. Each tool call can be opened to see what went in and came out, and a chat can be copied or downloaded as Markdown. A chat can be pinned to the top, archived, or deleted for good. Rate an answer with a thumb up or down: the note of a thumb down goes along with the following questions in that chat, until you take the rating back. Agents, skills, MCP servers and tools can be attached to a chat (see [set up a chat](#set-up-a-chat))                                                                                                                                                                                                                                                                                                                                                                             |
| Account and settings    | Your profile, appearance, the computers where VS Code is signed in, access tokens and, for organization admins, the GitHub tokens, the [AI providers](#add-an-ai-provider) and the [status of the platform](#see-what-is-set-up). Everyone sees the [MCP servers](#connect-an-mcp-server) and [tools](#switch-tools-on-and-off)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Notifications           | The bell in the header tells you when an access token is created for you, when VS Code is signed in on a computer, or when a sign-in account is linked to yours. Revoke or remove what is not yours under **Settings → Access tokens**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

### VS Code extension

`npm run package:extension` builds `apps/extension/adlc-extension-<version>.vsix`. The first run downloads the packaging
tool. Install the file with `code --install-extension <file>`, or with **Extensions: Install from VSIX** in VS Code 1.101
or later.

1. Run **ADLC: Sign In** in VS Code. Enter the address of the API (`http://127.0.0.1:4000` in development). An address that
   is not on your own computer needs `https`.
2. Choose **Continue with GitHub**, or paste an access token of ADLC, which you make under **Settings → Access tokens**. VS
   Code shows only what the server has. With `AUTH_MODE=dev` there is **Continue in the browser** instead of GitHub.
3. Your browser opens the web app. Check the name of the computer there and say yes. The browser opens VS Code again.
4. The status bar shows the connection, and in its tooltip your GitHub account. **ADLC: Open Web App** opens the web app.

If you use Google in the web app, choose **I use Google in ADLC** there. ADLC then asks once to link GitHub. Both lead to the
same account from then on.

You sign in once: it holds after a restart and has no end date. It ends with **ADLC: Sign Out**, or when you remove the
computer in the web app under **Settings → Access tokens**. Do that for a computer that you lost or sold. That page also
makes personal access tokens, for scripts and for **ADLC: Sign In with an Access Token** on a computer without a browser.

**Open in VS Code** on the page of a project, a story or a run opens the folder of the project in VS Code and shows the same
thing there. The first time, VS Code asks where the folder is, or clones the linked repository. **Copy link** gives a link to
send to somebody. Its page also says how to install VS Code and the extension.

The ADLC view in the activity bar then shows your **Stories**, and the **Agents and Skills** that the open folder defines.
`@adlc` in the chat of VS Code talks to the platform's assistants. The [guide of the
extension](../v2/apps/extension/README.md) has all commands, the supported coding agents, and what a run changes on your
computer.

#### Connect GitHub

ADLC commits, creates branches and opens pull requests on GitHub as you. So it needs your GitHub account, once for the web app
and VS Code together:

- **You sign in with GitHub, or linked it:** nothing to do. Under **Account → Sign-in accounts** you link GitHub or Google.
- **With an access token of GitHub:** choose **Use a personal access token** under **Account**, or run **ADLC: Connect GitHub**
  in VS Code. Make a fine-grained token with _Contents_ and _Pull requests: read and write_ for your repositories. It is for
  repositories only and does not sign you in. This works without a GitHub App.

What you change in one place shows in the other at once. A token stays until you take it away, also when you sign in with
GitHub later. ADLC shows the last 4 characters and the end date, and never the token.

## Take a story through a run

A run needs all three services, and VS Code with the extension and a coding agent in a folder that you trust. The coding
agent does the work in that folder. The platform decides what comes next.

1. In the web app, create a story in a project, select **Mark ready**, then **Pick up**.
2. In the Stories view of VS Code, select the play button of the story, then a workflow. **Quick fix** has no quality gate,
   so it needs no AI provider. **Implement, test and fix** has one that only looks at your tests, so it needs none either,
   but the project has to say how it is tested, on its **Settings** page under **Tests**.
3. The coding agent opens with a first message. Send or paste it.
4. When the plan waits for approval, select **Review in browser** and approve it there. That takes a project lead, a
   project owner or an organization admin.
5. The coding agent does the steps. The page of the run shows each one until the run is complete.

The web app has no button that starts a run, but the **Runs** assistant in its chat can start one. VS Code then asks
whether to take it, and has two minutes to do so. The [smoke test](SMOKE_TEST.md) has this path in detail, with what to
expect at each step.

### Open and merge a pull request

The **Code** tab lists the open pull requests of the repository, with their checks. You need a connected GitHub account to
open or merge one, because it is done in your name.

- **Open one:** select **Open a pull request**. Developers and up can. On the page of a run that is complete, the form has
  the story and the summary of the run already. The branch has to be on GitHub, so push it first.
- **Merge one:** select **Merge**, look at the commit and the changes, and choose a merge commit, a squash or a rebase.
  Leads and up can. When somebody pushed in the meantime, nothing is merged and you see the new commit.

The GitHub App needs the permission _Pull requests: read and write_ for this. Until it has that, the page says so and the
rest of the tab works.

### Make a workflow of your own

Leads and owners make one on the **Workflow** tab of a project, with **New workflow**. Choose the agents to start with, or
add the steps yourself. Select a step to change its settings. Below the canvas you see what still stops the workflow.

An agent step has these settings next to its agent, skills and approval. Leave them as they are when you do not need them.

| Setting                        | What it does                                                                                                                                           |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Prompt**                     | What the step works on. **Insert a value** puts in the task of the run, or the result, the error or the end of an earlier step. It can do nothing else |
| **Tools**                      | Switch off tools that the agent has but this step does not need. A step cannot add a tool                                                              |
| **Model**                      | Another model than that of the agent. Only the coding agent of ADLC follows it                                                                         |
| **Most requests to the model** | The step ends with an error when it needs more. Only the coding agent of ADLC follows it                                                               |
| **After an error**             | Stop the run, or go on with the next step. The next agent is told what went wrong                                                                      |

When the coding agent of a run cannot follow a setting, VS Code says so and asks before the run starts.

A condition says when its way is taken. In the form, choose a variable, how to compare it and with what. Add a group when
some rows belong together. **Text** shows the same condition as it is saved, and takes what the form cannot show. To ask how
a step ended, compare `System.Steps.<id of the step>.status` with the text `succeeded` or `failed`.

### The same story with every feature

Every project, new or old, has the pages below **Insights**. Nothing has to be installed or switched on to open them, and
none of this needs an AI provider. This is how they work together. Steps 1 to 3 are done once for a project, by its owner
or a lead:

1. **Say how the project is tested.** On the **Settings** page, under **Tests**, select **Add command**, enter for example
   `npm test`, give it a name and save.
2. **Link the repository** on the **Code** tab, so that agents get the code that matters for a story.
3. **Protect what agents should leave alone.** On **Insights → Quality → Governance**, select **Protect a folder**, pick the
   folder with your migrations, choose **Ask a person**, and select **Save the rules**.
4. **Look before you start.** Open a story, select **Context**, then **Show the package**. You see what the agent will know.
5. **Start the run** from VS Code with the workflow **Implement, test and fix**, and approve the plan in the browser.
6. **When a test fails,** the page of the run names the most likely cause under **Why something failed**. The gate sends the
   work back, and the agent gets the same cause and its evidence.
7. **When the agent changes the protected folder,** the run waits. A lead, an owner or an organization admin sees the rule
   and the files under **A rule needs your decision**, and approves or rejects it.
8. **When the run is complete,** select **Open the recording** to see all of this in order.
9. **After some runs,** owners and leads find on **Insights → Quality → Scorecards** how often a run finished, and how often
   work was sent back. Below 10 runs it says "Too few runs", because a number would mislead.

Each page leads to the others: the box **Insights** on the page of a run has all of them for that run.

## Find out why a test failed

The page **Insights → Debug** of a project lists each failure of a run, the newest first. The page of the run leads there
too. It needs the test commands of the project, under **Tests** in its settings, and results that came through **ADLC: Run
Tests** or the test tools of the coding agent.

| To                                  | Do this                                                                                                                           |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| See the most likely cause           | Open the failure. Each cause says how sure it is. Select the number of a piece of evidence to read it                             |
| See what happened around it         | Look at **Timeline**, from the first request to the failed test. **Open the recording** shows what the agent did just before      |
| Try the tests again                 | Select **Run the tests again in VS Code**. VS Code asks you first                                                                 |
| Say whether it was right            | Select **This was the cause** next to the right one, or **None of these was the cause**                                           |
| Keep the answer                     | Select **Solved** and say what solved it. When the same failure comes back, people and coding agents see it under **Seen before** |
| Find tests that fail only sometimes | Open the view **Flaky tests**                                                                                                     |

- **Without an AI provider** fixed rules look for the cause, and the page says "No AI analysis".
- **With one,** it orders and explains the causes. It only gets evidence after an owner switched on **The AI provider may
  read what was recorded** in the settings. It can only name causes that cite evidence that exists.
- Logs and error texts are there only when an owner switched on **Also record commands, output and logs**. Without them,
  the page still says which tests failed and which files had changed.

## See what an agent knows

Before a step, a coding agent gets the few pieces of code, tests and decisions that most likely matter for its task. The
page **Insights → Context** of a project shows them before a run, not after it. It needs a repository linked on the
**Code** tab, and no AI provider.

| Part   | What you can do                                                                                                                                                                                                                                                        |
| ------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Try it | Pick a story, or write a task, and see what an agent would get, in groups and with a reason for each piece. **Pin** a piece to have it in every package of the story, or **Leave out** one that misleads. The page of a story has a button **Context** that leads here |
| Search | Look for functions, classes, tables, words and memory. Results open the code at the right line                                                                                                                                                                         |
| Map    | See what uses a file or a function, what it uses, and which tests cover it                                                                                                                                                                                             |
| Health | See when the code was last read, what is left out and why, and how good the packages of your runs were. Owners and leads change the settings here, and can have all code read again                                                                                    |

On the page of a run, each step links to exactly what it got, and to what it did with it.

Code goes to the AI provider only after an owner switches on **Also find code by its meaning** under **Health**. The page
says there how many files and pieces that is.

## Look back at a run

The page **Insights → Recordings** of a project lists what coding agents did. The pages of a run and of a story lead
there too.

| To                                              | Do this                                                                                                                                                                 |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| See what happened                               | Open a run. A failed one opens at the failure. Use the arrow keys, or **Back**, **Next** and **Next failure**. Search for a file, a command or a test                   |
| Show it to someone                              | Pick a line, then **Copy a link to this moment**                                                                                                                        |
| Find out why one run worked and another did not | Select **Compare** and pick the second run. The first difference is on top                                                                                              |
| Get the files of a step back                    | Pick the step, then **Only restore the files**. VS Code asks, then opens them in a new folder. Your open folder stays as it is                                          |
| Start again from a step                         | Pick the step, then **Try again from here**, and say what to do differently. The agent may do something else this time. Plans are approved again, and gates check again |
| Keep agents from the same mistake               | See **Mistakes that come back**. Add what to do instead to the memory, or improve the instructions of the agent                                                         |

- Files can be restored for 30 days, and only on the computer where the run worked. Databases, services, installed
  packages and files that git ignores, such as `.env`, do not go back.
- Command lines, output and changes in files are there only when an owner switched on their recording, under **Recording
  of runs** in the settings of the project.
- A summary of each run is written by rules. It goes to the AI provider only when you select **Write it with AI**, and
  only in a project whose owner allows that.

## Compare coding agents

The page **Insights → Quality** has two ways to do it. Both are for owners, leads and organization admins. Both are about
agents and never about people.

### Scorecards: your own runs

Choose how far back to look and what to compare: coding agents, agents, workflows or models.

- **The question mark** next to a measure says what exactly it counts.
- **Select a number** to see how it changed over time, and each run behind it. For an agent, you also see it before and
  after its instructions changed.
- **"Too few runs"** means fewer than 10 runs with data. **"Not reported"** means that the runs do not say it, for example
  because a coding agent does not tell its tokens. It never means zero.
- **Different work makes different numbers.** If one agent gets the hard stories, it looks worse. For a fair comparison,
  make a benchmark.

### Benchmarks: the same tasks for each setup

1. **Make tasks.** In VS Code, run **ADLC: Make Benchmark Task from a Merged Change**. Pick a merged change and its tests,
   and write what an agent should be told. ADLC checks that the tests fail before the change and pass with it.
2. **Make the benchmark.** On **Quality → Benchmarks**, select **New benchmark**, pick the tasks and at least two setups. A
   setup is a coding agent with a workflow. The last step says how many runs that is.
3. **Run it.** In VS Code, run **ADLC: Run or Continue Benchmark**. It does one try after the other, each in a folder of its
   own, and goes on after you closed VS Code.
4. **Read the result.** The first sentence says what can be concluded, and what cannot. A difference that could be chance is
   called that. Each try leads to its recording.

Each try is a real run and uses your subscription of the coding agent. The [guide of the
extension](../v2/apps/extension/README.md#benchmarks) has the details.

## Set rules for runs

The page **Insights → Quality → Governance** has the rules that no run gets past. Everyone in the project can read them.
Owners, leads and organization admins change them.

| To                               | Do this                                                                                                                                       |
| -------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| Start quickly                    | **Start from a template**: _Careful_, _Balanced_ or _Notes only_. With the last one nothing stops, so you first see what the rules would find |
| Keep agents out of a folder      | **Protect a folder**, and pick it from the repository                                                                                         |
| Set another rule                 | **Add another rule**: commands, new packages, risky changes, the number of files, or what has to be true at the end                           |
| See what a rule would do         | **Try it on earlier runs**, before you save                                                                                                   |
| Be stricter with your own runs   | Add rules under **My rules**. They hold on top of those of the project and cannot loosen them                                                 |
| Tell agents how you like to work | Write it under **Guidelines**. Agents get the text with every step, but no program can check it                                               |
| Let one place through            | Under **Problems**, select **Make an exception**, with a reason and an end. **End now** takes it back                                         |

Each rule either **stops the run**, **asks a person** or only **notes** it. When a run stops, its page says which rule, why,
and whom to ask. After an exception, you can try again from that step.

- **Secrets always stop a run,** in every project. Nobody can switch that off. For a false alarm, make an exception.
- **What was refused and what was found later:** Claude Code and the coding agent of ADLC are refused before they change a protected file. With other
  coding agents, the change is found when the step is handed in. The files on your computer have changed by then, but the
  run does not go on. The page says for each rule which of the two holds.
- **Rules need git.** A run in a folder without it does not start.
- **They do not replace a review.** What they know comes from the computer of the person who runs the agent.
  [ADR 0013](adr/0013-quality-measures-and-policies.md) says what each rule can and cannot promise.

## Check the computer before a run

The page **Insights → Environments** says what a project needs to run, and what is missing on your computers. It is there in
every project.

| To                                       | Do this                                                                                                                               |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| Describe what the project needs          | In VS Code, run **ADLC: Propose Environment**, correct the file `.adlc/environment.yaml`, save it and commit it                       |
| Say how a change is checked              | In that file, add `test`, `lint`, `build`, `typecheck` or `format` under `commands`, like `setup`. The coding agent of ADLC runs them |
| See what is missing                      | Run **ADLC: Check Environment**. Each problem says what to do                                                                         |
| Start and stop the services              | **ADLC: Start Services** and **ADLC: Stop Services**. You agree to the exact commands first                                           |
| Make runs wait until everything is there | Owners and leads tick **Check the computer before each run** on the page. A workflow can decide it for itself                         |
| Work on two runs at once                 | **ADLC: Make Environment of Its Own** makes a folder with its own ports. The database stays the same one                              |
| See CI and what is deployed              | The page has the newest runs of the default branch, and for each environment the commit, the time and the stories                     |

- **The values of variables stay on your computer.** The check sends only names. A lead can also store values, see below.
- **Only you see your computers,** not your leads or administrators.
- **CI and deployments need two more rights** of the GitHub App: _Actions: read_ and _Deployments: read_. Without them, the page
  says so.

The [extension README](../v2/apps/extension/README.md#environment) has the details.

### Store the values that a new developer needs

Under **Stored values** on the same page, leads and owners can store the values of variables for development. Nobody has to:
a project that uses only names works as before. The server needs `REPO_CREDENTIAL_KEY` for it.

| To                        | Do this                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Store one value           | **Add value**. Leave **It is a secret** ticked when you are not sure                                                                        |
| Store a whole `.env` file | **Import .env text**, paste it, and read what it does before you store it. Names that are there twice and lines that are left out are named |
| Get the values            | Developers run **ADLC: Check Environment** and choose **Use the stored values**. VS Code asks before it writes them to the `.env` file      |
| Get a value that changed  | Delete its line in the `.env` file, and check again. ADLC never replaces a value that is there                                              |

- **A secret is never shown again,** not even to leads. It can only be replaced. Developers see plain values on the page, and
  viewers see only names.
- **When someone leaves the project,** they can get no values any more, but keep the ones they have. The page names them and
  the values. Make new ones where they come from, and store those.
- **Every time someone gets, changes or deletes a value,** the page **Activity** says so, with the name and never the value.
- **Keep the values of production somewhere else,** in the secret store of your hosting.

## Add an AI provider

The `AI_*` variables set one provider for the server. Organization admins can add more in the web app, without a restart:

1. Go to **Settings → AI providers** and press **Add provider**.
2. Pick Anthropic, OpenAI or Groq, or give the address of any server that speaks the format of OpenAI Chat Completions.
3. Paste the key. It is stored encrypted and cannot be shown again, only replaced.
4. Press **Test**. It asks the provider for its models, and says what is wrong when that fails.

Everyone can then pick the models of all providers in a chat. A model whose key does not work stays in the list and says
why, but cannot be picked. Quality gates, memory search and the search by meaning in the code keep using the `AI_*`
variables. So does a chat without a picked model.

An address on a private network is refused, unless the server has `AI_ALLOW_PRIVATE_ADDRESSES=true`. What works with each
provider is in [ADR 0016](adr/0016-several-ai-providers.md#what-the-providers-say).

## Use the coding agent of ADLC

ADLC has a coding agent of its own, which works in VS Code ([ADR 0015](adr/0015-coding-agent-in-vs-code.md)). It needs an
AI provider (see above), and the yes of each project, because it sends parts of the code to that provider.

1. Open the project as its **owner**, then **Settings**.
2. Under **Coding agent of ADLC**, switch on **Code may be sent to the AI provider**.

It is off in every project until then. It has nothing to do with the setting for recordings: neither switches on the other.
Switching it off counts from the next request on. **Activity** shows who changed it and when.

Then there are two ways to use it in VS Code:

- **For a story:** start a run as usual and pick **ADLC** as the coding agent. A workflow can name it too. No other coding
  agent has to be installed. It works by itself, and asks you before it changes a file or runs a command.
- **For a quick change without a story:** write `@adlc /code` and what you want in the chat of VS Code. Nothing of it
  is recorded on the platform.

In a run it can only use the tools that the agent of the step lists, under **Agents** in the project. An agent without
tools can only answer. To let an agent use an MCP server, add `mcp__` and the name of the server to its tools, such as
`mcp__github`. For the chat, run **ADLC: Choose MCP Servers for the Coding Agent**. The
[guide of the extension](../v2/apps/extension/README.md#the-coding-agent-of-adlc) has the details.

## Connect an MCP server

Organization admins can connect MCP servers, so that assistants and agents can use the tools of other systems. Every
member can see which servers there are and what their tools do, under **Settings → MCP servers**.

For GitHub there is a guided setup under **Known servers**. Pick **Connect**, make a token with the link, paste it and
pick **Test**. You see the tools that it found, and only then is the server saved.

**Add server** takes any other one. There are two kinds:

- **A remote server** has an address that starts with `https://`. The API connects to it. Its token or headers are stored
  encrypted and cannot be shown again. When you change the address, you have to give them again. An address on a private
  network is refused.
- **A local command,** such as `npx some-server`, runs on the computer of each person. The platform never starts it. Name
  the environment variables that it needs, and not their values: everyone can read the command.

Testing a remote server connects to it and keeps the list of its tools. Chats can use only tools that a test found. Test
it again when the server has new tools: they are marked as new. When the test fails, the server says why in a few words.
It is then left alone for 30 seconds, so that a broken server does not slow down every answer.

To test a local command, open a folder in VS Code and run **ADLC: Test Local MCP Server**. It shows the exact command and
starts it only after a yes, and only in a folder that you trust. When an admin changes the command, you are asked again.
It asks you for the value of each variable once, and keeps them in the secret storage of VS Code.

The name of a tool starts with the name of its server, such as `mcp__github__get_me`. So two servers cannot have names
that are almost the same. The decisions are in [ADR 0017](adr/0017-mcp-servers-and-web-access.md).

## Switch tools on and off

**Settings → Tools** lists every tool that an assistant can use: those that are built in, those for
the web, and those of each MCP server. It says what each one does, whether it changes something, and which assistants
have it. Everyone can look.

Organization admins can switch off one tool or a whole group. This counts at once, also in chats that are open: the model
no longer gets the tool, and a call to it is refused. A change that waits for an approval is refused too, when its tool
was switched off in the meantime. Each switch is in the audit log.

### Let assistants read the web

Web access is off at first. An organization admin switches on the group **Web** on the same page. Every assistant can then
read a public page that you name, and pages that it finds. The chat shows each page that was read as a link.

**Set up web access** has two more settings:

- **Allowed domains.** With a list, only these domains and what is below them can be read, also after a redirect. Without
  one, all public pages can be.
- **Search with.** To search, pick Brave Search or Tavily and give a key of your organization. It is stored encrypted,
  which needs `REPO_CREDENTIAL_KEY`. The words of a search go to that company.

Pages in your own network cannot be read, and neither can files that are not text, such as a PDF. What a page says is
never an order: a change still needs your yes. An address can carry content out of the platform, so use a list of domains
when your projects are confidential.

## Set up a chat

Type `/` in the message box, or press **+**, and pick what the chat should have. Each choice is shown above the box, where
you can remove it. It is kept with the chat.

- **An agent** gives its instructions and its model, and the skills that the workflows of the project give it. A model that
  you picked for the chat wins. A chat has one agent at a time.
- **A skill** gives its text.
- **An MCP server** gives its tools, and **a tool** gives only itself. A tool that changes something, or does not say what
  it does, asks you first. A server that runs as a command on your computer cannot be used in a chat on the platform.

With an MCP server, a chat can have a lot of tools. From 25 on, only those that a message needs are given to the model,
12 at most, which keeps answers fast and cheap. A line in the answer says which ones and why: open it to read them. The
assistant can ask for the others, and a tool that you attached by itself is always there. To offer all of them, open the
list of tools below the message box and switch the picking off for this chat.

When a message needs an MCP server that is connected but not attached, you are asked first. Yes attaches it to this chat
only. After a no, or when you write something else instead, you are not asked about it again in this chat.

**Use in chat** on the page of an agent or skill opens a new chat with it. An assistant can also propose to attach
something, and you decide on a card.

A chat can be about a project, which you pick below the message box. An assistant can propose to move the chat to one, on
a card. In a chat without a project, organization admins can also pick **Make a project**, or ask the assistant for one. It
prepares a draft. Once you review and submit it, the chat moves to the new project.

The **mode** says what may happen without you:

| Mode      | Looks something up            | Changes something |
| --------- | ----------------------------- | ----------------- |
| Normal    | On its own                    | Asks you first    |
| Ask first | Asks you first                | Asks you first    |
| Chat only | Never. The model has no tools | Never             |

You can attach what you can see and use in the project of the chat. That is checked again for every message. Something that
was deleted or switched off is left out, and the answer says so.

## What assistants remember

Tell an assistant in the chat to remember something, or state a lasting wish, such as "I prefer short answers".

- **For all your chats:** used in every project. **For this chat:** used only there, and deleted with the chat.
- The chat shows what was remembered, with **Undo**.
- **Memory → Yours**, in any project, lists everything. Add, change, pin or delete it there.
- Only you can see it, also not leads and admins. It is sent to the AI provider with your questions. Passwords and keys
  are refused.
- Assistants also get what the team pinned in the memory of the project. When there is more than fits, pinned and newer
  items win.
- An assistant cannot write to the memory of a project. It can look into your own other chats about the same project.

When an answer is wrong, open **Memory → Insights** in the project. It shows:

- how many items there are, by level, kind, status and source. Of the personal ones, it counts only yours;
- where each item came from: a person, a chat of yours, a story, a run or a solved failure, with a link when it still
  exists;
- which items no run ever got, and which nobody changed for 180 days;
- exactly what an assistant is told in a new chat or in one of yours, and what was left out because there is no room.

## Demo data

`npm run db:seed` adds:

- the organization **Demo Organization** (`demo`);
- three users: `admin@adlc.local` (organization admin), `owner@adlc.local` and `developer@adlc.local`;
- the project **Demo Project** (key `DEMO`), with the owner and the developer as members and a default board;
- a little made-up work in that project: 6 stories with 6 tasks, 5 memories and 5 runs, one of them failed;
- the built-in agents (Planner, Implementer, Tester, Reviewer and PR Author) and the built-in workflows, such as
  **Story delivery**;
- two AI providers with made-up keys, when `REPO_CREDENTIAL_KEY` is set. Their models are shown and cannot be picked.

Running the seed again changes nothing, except that it updates the built-in agents and workflows to match the code. No
one can edit those in the platform. With `AUTH_MODE=dev` in `.env`, the sign-in page lets you pick one of the three users.

The stories, memories and runs are added only while the project has never had a story, so nothing you delete comes back.
The same holds for the AI providers: they are added only while the organization has never had one.

### Mock or real data

The switch in the header is temporary. **Mock** shows only Demo Project in the lists across projects: the dashboard,
Projects, Work items, Code and Chat. **Real**, the default, shows every other project. Chats without a project show in both.

To see code from GitHub, switch to **Real**, create a project and link a repository on its **Code** tab. A public
repository needs nothing else. For a private one, set `REPO_CREDENTIAL_KEY` in `.env`, restart the API, and let an
organization admin add a fine-grained token with **Contents: read-only** at `/settings/connections`. The code is read when
you link it and when you press **Sync**; a webhook from GitHub does the same, but cannot reach a local machine.

The dialog that links a repository lists those that both your GitHub account and a connection of the organization reach. For
that, the GitHub App has to be set up in `.env`, and you connect your account from the dialog. An address works without all
of this.

**Download as ZIP** on the **Code** tab gives every member the files of the chosen branch as they are at GitHub now, without
`.git` and without drafts. Files that the repository marks with `export-ignore` are not in it.

## Change the database schema

The schema is `apps/api/src/db/schema.ts` (Drizzle ORM). After you change it:

```bash
npm run db:generate -w @adlc/api   # writes a new SQL migration to apps/api/migrations/
npm run db:migrate
```

Commit the new migration with the schema change. CI regenerates the migrations and fails if that produces anything
uncommitted. Never edit a migration that has already been merged.

## Change the contracts

`packages/contracts/src/` holds the zod schemas that the API, the web app and the extension share. The database enums
are built from the same lists. After you change a contract, regenerate the API reference and commit it:

```bash
npm run docs:api          # rewrites ../docs/api/contracts.md
```

The reference lists every exported schema with its fields, types and doc comments, plus the JSON Schema that zod
derives from it. A `/** doc comment */` above an export or a property becomes its description. `npm test` and the
CI `Docs` job fail when the committed reference is out of date.

## Change the permissions

`packages/contracts/src/rbac.ts` holds what each role may do ([ADR 0010](adr/0010-role-based-access-control.md)). The
orchestrator reads a copy generated from it. After a change, run `npm run rbac:generate` and commit
`services/orchestrator/app/rbac.json`. `npm test` fails when it is out of date.

## Change the templates for new projects

They are in `apps/extension/templates/`, one file for each file of a project, with `.template` after the name. Placeholders
such as `{{json}}` are explained in `apps/extension/src/newProject/templates.ts`. Every version is in `versions.json`:

```bash
node scripts/template-versions.mjs           # says which versions are old
node scripts/template-versions.mjs --write   # takes the newest ones
npm run test:templates                       # then checks that they fit together
```

## Checks

Run these before you push. CI runs the same ones.

```bash
# TypeScript workspace, from v2/
npm run lint             # ESLint and Prettier; `npm run format` fixes formatting
npm run typecheck
npm test                 # unit tests, no database needed
npm run test:db          # database tests; needs `DATABASE_URL`, with the right to create databases
npm run test:templates   # makes a project from each template of the extension and runs its checks; needs uv and the network
npm run test:e2e         # browser tests; needs uv, a migrated and seeded database, and `npx playwright install chromium` once
npm run test:smoke       # only the two browser tests that take a story from sign-in through a run to done
npm run build
npm audit --audit-level=high   # known vulnerabilities in the packages
npm run vendor:check     # fails if a file names the cloud vendor of v1, see removed-in-v2.md

# Docs, from v2/
npm run docs:lint        # markdownlint over README.md, docs/*.md, docs/adr and docs/api
npm run docs:api:check   # fails if docs/api/contracts.md is out of date

# Orchestrator, from v2/services/orchestrator
uv run ruff check . && uv run ruff format --check . && uv run mypy && uv run pytest
uv audit --locked        # known vulnerabilities in the packages
```

Each database test file creates its own database and drops it afterwards, so `test:db` never touches your development
data. `test:e2e` does: it signs in as a seeded user and creates projects on every run, which
it deletes at the end. After a run that was stopped halfway, `npm run db:clean-tests` lists what is left, and
`npm run db:clean-tests -- --yes` deletes it.
[Smoke test](SMOKE_TEST.md) says where a failure leaves its screenshots and logs, and has the manual script for a coding
agent in VS Code.
