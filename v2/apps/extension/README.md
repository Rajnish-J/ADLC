# ADLC for VS Code

Connects VS Code to your ADLC platform: work on governed runs with your coding agent, follow your stories, talk to the
platform's assistants, and sync the agents and skills your project defines.

## Sign in

1. Run **ADLC: Sign In** from the Command Palette and enter the platform URL, which is the address of the API.
2. Choose **Continue with GitHub**, or paste an access token of ADLC. You see only what your platform has: a platform in
   development mode has **Continue in the browser** instead of GitHub.
3. Your browser opens the web app. Sign in there when you have to, check the name of the computer, and say yes.
4. The browser opens VS Code again, which is now signed in.

If you use Google in the web app, choose **I use Google in ADLC** there. ADLC asks once to link GitHub to your account.

You do this once. VS Code stays signed in after a restart and after an update, also when you do not use it for a long time.
It ends when you run **ADLC: Sign Out**, or remove the computer in the web app under **Settings → Access tokens**. Do that
when you lose or sell a computer. Without a connection, ADLC tries again every minute by itself.

On a computer without a browser, or in an editor that links cannot open, create a personal access token under **Settings →
Access tokens** and run **ADLC: Sign In with an Access Token**. Such a token has an end date.

**ADLC: Connect GitHub** connects the GitHub account that ADLC commits with, in the browser or with a fine-grained access token
of GitHub. ADLC checks the token and keeps it encrypted. VS Code does not keep it. The web app shows the same account, and so
does the tooltip of the status bar.

The URL must use `https`, except for an address on your own computer. The status bar shows the connection. VS Code keeps
the URL and the sign-in in its secret storage, not in your settings. On Linux, that needs a keyring. Without one, VS Code
may forget the sign-in when it closes.

## Open VS Code from the web app

**Open in VS Code** on the page of a project, a story or a run starts VS Code, opens the folder of the project and shows
what the page is about. **Copy link** there gives a link for somebody else. When nobody is signed in, the sign-in starts
first and the link goes on after it.

A folder is the one of the project when one of its git remotes is the repository that is linked with the project. ADLC
remembers it. The first time it asks: choose the folder, or clone the repository into a folder of your choice, with the
rights that git has on your computer. Another folder counts only when you say so. When the folder is not open yet, it opens
in a new window, or in this one when this one is empty. VS Code still asks whether you trust the folder.

A link never starts a run by itself, and a run that waits for you is only offered. A link for another platform than the one
you are signed in to stops and says so. The links start with `vscode://`, so they open VS Code and not an editor that is
made from it.

## New project

**ADLC: New Project from Template** starts the code of a project. You choose the project of the platform, a template and an
empty folder.

| Template   | What you get                                    | Needs   |
| ---------- | ----------------------------------------------- | ------- |
| Blank      | a README                                        | nothing |
| Next.js    | a web app with TypeScript and Tailwind CSS      | Node.js |
| FastAPI    | an HTTP service in Python with a health address | uv      |
| Python CLI | a command in Python                             | uv      |

Each one has a `.gitignore`, a test that passes, and an `.adlc/environment.yaml`, so ADLC can check your computer and start
the services. ADLC writes the files and makes the first commit. It installs nothing: the README says how to, or run **ADLC:
Set Up Project or Fill Database**. When you want it, you also get a `.devcontainer/devcontainer.json`. ADLC never starts a container.

Then you can give the address of a GitHub repository that you made and that is still empty. ADLC pushes there after a yes
that names it, with the rights that git has on your computer. The owner of the project can link the repository at once. When
the push fails, the project stays in its folder, and you can try again.

## Runs

A run takes a story, or a quick fix, through a workflow. The platform decides what comes next. Your coding agent does the
steps in your folder: it plans, waits for the approval when the workflow wants one, and does the work.

Start a run in one of these ways:

- In the **Stories** view, select the play button of a story, or run **ADLC: Start Run**.
- In the chat of the web app, ask the **Runs** assistant to start one. VS Code asks whether to start it here. If it does not, select **Open in VS Code** on the
  page of the run. A run waits two minutes for VS Code.
- In the chat, write `@adlc /run DEMO-12`.

You need an open folder that you trust, and a coding agent: one in VS Code, or [that of
ADLC](#the-coding-agent-of-adlc). A window works on one run at a time. Runs that were
started elsewhere never begin without your yes. When a plan waits for approval, **Review in browser** opens the run.

ADLC opens the coding agent with its first message. In Claude Code you send it yourself. For most others the message is
copied, and you paste it.

### Coding agents

| Coding agent                                 | Gets its steps by | Tool calls and skills seen | Changed files         |
| -------------------------------------------- | ----------------- | -------------------------- | --------------------- |
| ADLC                                         | the extension     | yes                        | seen by ADLC and git  |
| Claude Code                                  | MCP tools         | yes, by hooks              | seen by hooks and git |
| GitHub Copilot, Codex                        | MCP tools         | no                         | seen by git           |
| Cline, Roo Code, Kilo Code, Continue, Gemini | step files        | no                         | seen by git           |

Only the agent of ADLC reports its model and its tokens. In a folder without git, the changed files are those that the agent names.

The MCP tools come in groups. A step gets the groups it needs, because every tool takes some of the agent's attention:

| Group     | Tools                                                         | Agents with step files                                  |
| --------- | ------------------------------------------------------------- | ------------------------------------------------------- |
| `run`     | `adlc_next_step`, `adlc_submit_plan`, `adlc_complete_step`    | read the step from a file and write the result to one   |
| `memory`  | `adlc_search_memory`, `adlc_add_memory`                       | get what fits the task in `memory.md`, and cannot write |
| `context` | `adlc_get_context`, `adlc_find_code`, `adlc_get_dependencies` | get the same `context.md` as every agent                |

A step can come with a file `context.md`: the code, tests and decisions that most likely matter for its task. ADLC compares
each file in it with the one on your computer. When yours is another one, the file says so and has your lines. Making it
takes ten seconds at most. Without it the step starts anyway, and the page of the run says why.

Only Claude Code is known to read the list of tools again when it changes, and only with the newer MCP protocol. All other
agents get every group from the start. An answer with more than 30,000 characters is cut, and says how to get the rest.

### The coding agent of ADLC

ADLC has a coding agent of its own, so a run needs no other one. You find it as **ADLC** in the list of coding agents when a
project of yours allows that code goes to the AI provider. The owner sets that in the settings of the project. You have to
be a developer, a lead or an owner of it.

- **It asks before it changes something.** A change opens as a diff with **Allow** and **Reject**. A command is shown
  word for word, and you can allow the same one for the rest of the run. Closing the question is a no.
- **It stops when you cancel** the notice that shows its work. The step stays open. **ADLC: Continue Coding Agent** goes on
  with it, also after the agent stopped because of a problem. So it does after you closed VS Code, when you take up the run
  again.
- **What it says and does** is in the output **ADLC Agent**.
- **Its tools** are those that the agent of the step lists. ADLC tells you about names that it does not know. An agent
  without tools can only answer.
- **A step of a workflow can have settings of its own:** fewer tools, another model, or a limit of requests to the model.
  Other coding agents do not follow the model and the limit, and are only asked to use fewer tools. ADLC then says so and
  asks you before the run starts.
- **MCP servers** are used when the list names them, such as `mcp__github` for all tools of a server, or
  `mcp__github__get_me` for one. A call that changes something waits for your yes.
- **It never** pushes, resets or deletes a branch, and it does not open files that usually hold secrets.

Without a run, write `@adlc /code` in the [chat](#chat).

### What a run changes on your computer

- The MCP server listens on `127.0.0.1` only, on a random port, and only during a run. Each agent needs its own secret.
- For Claude Code, ADLC adds entries to `.mcp.json` and `.claude/settings.local.json`; for Codex, to
  `.codex/config.toml`. They are taken out after the run, and when you close the window. During the run, git ignores
  these files through `.git/info/exclude`.
- A settings file that is in your repository is never touched. The agent then works with step files. So it does when it
  does not find the tools and you select **Use step files**.
- Step files, and the instructions of agents and skills, are in `.adlc/runs`, which git ignores. The next run deletes
  them.
- Codex reads its settings only in a folder that it trusts.

### What is recorded

During a run the status bar says **Recording** with the name of the story. Hold the mouse over it to see how much is
recorded.

- **In every project:** the names of the tools that Claude Code and the agent of ADLC use, the paths of files, how commands ended, and which
  files changed in the folder. That includes files that you change yourself during the run.
- **Only when the owner of the project switched it on:** command lines, their output, and what changed in the files.
- **Never:** the content of files such as `.env`. The values in them are taken out of everything else.
- **Pause:** click on the line in the status bar. Nothing more is recorded until you click again, and the run shows the
  pause. Results of steps and tests are still sent. The rules of the project hold during a pause too, so the names of
  changed files and where a secret was found are sent as well, but never the secret. After a pause, what changed in
  the files is left out for the rest of the run. The names of the files are not.
- Another Claude Code session in the same folder is not recorded.
- Without a connection, everything waits in `.adlc/runs`, without secrets, and is sent later.

### What is checked

When an agent hands in a step, ADLC looks at what changed in the repository since the run began, and the rules of the
project decide what comes of it.

- **Secrets** stop the run, in every project. Only the file, the line and the kind are sent, never the value. If you have
  [gitleaks](https://github.com/gitleaks/gitleaks), it is asked too.
- **New packages,** and those with a known hole. For that, `npm audit` or `pnpm audit` runs when the lock file has something
  new.
- **Risky changes,** such as a skipped test or a switched-off TLS check. Your lead sees them as notes.
- A run needs git, because everything here goes by what git says.

### Going back to a step

At the start of each agent step, ADLC saves the files of the folder in your local git repository, under `refs/adlc`. Your
files, branches and stash stay as they are. The page **Recordings** of the web app then offers two things for a step:

- **Only restore the files:** VS Code asks, makes a new folder next to your repository, in `<repository>-adlc/`, and opens
  it. Your open folder stays as it is.
- **Try again from here:** the same, and a new run starts there. The agent may do something else this time. Plans are
  approved again, and gates check again.

What to know:

- **It does not go back:** databases, services, installed packages, and files that git ignores, such as `.env`.
- **It needs** git with at least one commit, and works only on this computer. The folders of submodules are empty.
- **Saved files are deleted after 30 days.** ADLC asks before it deletes a folder that it made.
- A normal `git push` does not send the saved files. `git push --mirror` does.

## Tests

**ADLC: Run Tests** runs a test command of the project during a run, and sends the results to the run. The commands are in
the settings of the project, under **Tests** in the web app. ADLC reads the reports of Vitest, Jest, Playwright and pytest, and JUnit XML of any other.

- **You are asked first.** VS Code shows the exact command, and asks again when the command, its folder, the server or
  what is recorded changes. Nothing runs in a folder that you do not trust.
- **The command runs with your rights,** as if you typed it. ADLC adds only the options for a report, and nothing to your
  files.
- **The Debug page** of the web app can ask for the tests again. That works in the window that works on the run, and VS
  Code asks you each time.
- **Cancel** in the notice ends the command with everything it started. After 15 minutes it is stopped.
- **When a test fails,** ADLC also reads the new lines of the project's log files, and for Playwright the errors of the
  console and the failed requests. It reads no headers, cookies or bodies, and the trace is deleted.
- **What is sent:** names and results. Output, logs and errors only when the owner of the project switched on recording
  of output. Secrets with a known shape and the values of `.env` files are taken out before.
- **A server for the tests:** the project can name one. It is started when its address does not answer, and stopped after
  the tests.

A missing or broken report is shown as a problem with the exit code, and never as a success.

## Environment

A project can say in the file `.adlc/environment.yaml` what it needs: tools, packages, the names of variables, services and
commands. The file is in the repository, so everybody has the same one. **ADLC: Propose Environment** makes a first version
from the files of the project. You read it, correct it and save it.

**ADLC: Check Environment** compares it with this computer and changes nothing. The **Environment** view shows what is
missing and what to do: a tool in another version, packages that are not installed, a variable without a value, a port
that another program uses, or a database that does not answer.

**ADLC: Start Services** starts the services in their order and waits until each one answers.

- **You are asked first.** VS Code shows the exact commands, and asks again when one of them changes. Nothing runs in a
  folder that you do not trust.
- **Ports:** when a port is used, a service gets a free one, if its command or its variables hold `${port.name}`. Otherwise
  ADLC says which program uses the port.
- **Only what ADLC started is stopped by it:** with **ADLC: Stop Services**, when the window closes, and at the end of the
  run that they were started for. What ran before stays.
- **After a crash of VS Code,** the next window finds the services that are left and offers to stop them. It compares the
  number and the start time of each process, so it never stops another program.
- **Containers** need three yeses: of the project, of the setting `adlc.allowContainers` on this computer, and of you
  for the command.
- **The values of variables stay on this computer.** ADLC reads whether a name is set. To see whether a database answers,
  it opens a connection to its address and sends nothing. Logs are shown without the values of `.env` files.

**Stored values:** a project can store values for its developers. When the check finds that one of these variables is missing,
it offers **Use the stored values**. ADLC shows the names and the file, and gets the values only after your yes. It adds them
at the end of a `.env` file that git ignores, and never replaces what is there. To take a value that was changed, delete its
line and check again. The audit log of the project keeps that you got the values.

**ADLC: Make Environment of Its Own** makes a new folder for another run, in `<repository>-adlc/`, with the last commit on a
new branch. Its services get free ports. ADLC offers it when you start a run while another one works with the same
repository.

- Files such as `.env` are not in git. ADLC copies them there only after your yes, and deletes them with the folder.
- **The database is the same one.** ADLC warns when two runs on this computer use the same database. Change its address in
  the new folder to have two.
- **ADLC: Delete Environment** says first whether something in the folder changed.

**A run can wait for the check.** Owners and leads turn that on for the project, and a workflow can decide it for itself.
The check then runs before the first step. When something is missing, ADLC tells you what to fix, looks again now and
then, and the same run goes on. Agents get tools to check the environment, start the services and read their logs. You
still agree to the commands first.

**In the web app,** the page **Insights > Environments** of a project shows your computers, what runs on them, and the state of
CI and deployments. Its links check this computer or stop services here. ADLC asks you before it stops anything.

**What the platform gets** is the name of this computer, the name of the folder, what a check found and which services
run. Never the value of a variable. Only you see it, not your leads or administrators.

## Benchmarks

A benchmark gives the same tasks to two or more setups, so that you can compare them. You make it on the page **Quality**
of the web app, and it runs in VS Code. It is for owners and leads of a project.

**ADLC: Make Benchmark Task from a Merged Change** turns a merged change into a task. You choose the change and its tests, write what an agent
should be told, and name the commands. ADLC then tries both: the tests must fail before the change and pass with it.
Otherwise the task is not saved.

**ADLC: Run or Continue Benchmark** does one try after the other:

- **You are asked first.** VS Code shows how many runs there are and every command. They use your subscriptions of the
  coding agents.
- **Each try gets a new folder** in `adlc-work` in your home folder, which opens in another window. It has the files at
  the start of the task and one commit, without the history. It is deleted after the next try. Your open folder stays as
  it is.
- **Trust the folder** `adlc-work` once, and VS Code does not ask for each try.
- **Send the first message** of each try yourself in Claude Code, and paste it in most other agents. Plans are approved
  by the platform.
- **You can close VS Code.** Open the folder again, and it goes on. **ADLC: Stop Benchmark After This Try** lets the
  try at work come to its end, and **ADLC: Skip This Try of the Benchmark** leaves it out.
- **What git ignores is not there,** such as `.env`. The commands that make the folder ready have to bring it.

## Stories

The Stories view shows the open stories assigned to you, then the board of each project. It follows what others change.
Select a story to open it in the web app.

## Chat

`@adlc` answers questions about your projects, stories, runs and memory, and prepares drafts. A change it wants to make is
shown first, and happens only when you approve it. The conversation is in the web app too.

- `@adlc /stories` lists your open stories.
- `@adlc /run DEMO-12` starts a run. Text after the key goes to the agent as instructions.
- `@adlc /code Add a test for the login` lets the [coding agent of ADLC](#the-coding-agent-of-adlc) change the code in the
  open folder, without a story. It shows each change first. The rules of the project about files and commands hold. The
  conversation is only in this window and is not recorded. It does not start while a run is at work here.

## Agents and skills

The ADLC view in the activity bar lists what the open folder defines, by source:

| Files                          | Become |
| ------------------------------ | ------ |
| `.claude/agents/**/*.md`       | agents |
| `.claude/skills/**/SKILL.md`   | skills |
| `AGENTS.md`                    | agents |
| `agent.yaml`, `agent.yml`      | agents |
| `.github/agents/**/*.agent.md` | agents |
| `.cursor/rules/**/*.mdc`       | agents |

Files are read, never run. The list follows your changes. Files that cannot be used, or lack something, are in the
Problems panel. When two files define an agent or a skill of the same name, the first source in this table wins.

**ADLC: Sync Agents and Skills** sends them to a project, after you confirm:

- You need to be a lead or an owner of the project, or an organization admin.
- The project must not have a linked GitHub repository. With one, the platform reads the default branch itself.
- Agents and skills that came from a repository or an earlier sync, and are no longer in your files, are removed from
  the project, unless a workflow uses them.
- A new agent starts switched on, or off when its file has a problem.

## Commands

| Command                                            | What it does                                                                                 |
| -------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **ADLC: New Project from Template**                | Writes a template into an empty folder, and can push it to an empty repository               |
| **ADLC: Start Run**                                | Starts a run on a story or a quick fix, in this window                                       |
| **ADLC: Open Run in Browser**                      | Opens the run of this window in the web app                                                  |
| **ADLC: Pause or Resume Recording**                | Stops recording the run of this window, or goes on with it                                   |
| **ADLC: Continue Coding Agent**                    | Lets the coding agent of ADLC go on with its step                                            |
| **ADLC: Choose MCP Servers for the Coding Agent**  | Says which servers `@adlc /code` may use in this folder                                      |
| **ADLC: Run Tests**                                | Runs the tests of the project for the run of this window                                     |
| **ADLC: Run or Continue Benchmark**                | Runs a benchmark, or goes on with it                                                         |
| **ADLC: Stop Benchmark After This Try**            | Starts no other try                                                                          |
| **ADLC: Skip This Try of the Benchmark**           | Leaves out the try of this window                                                            |
| **ADLC: Make Benchmark Task from a Merged Change** | Turns a merged change into a task, and checks it                                             |
| **ADLC: Check Environment**                        | Says whether this computer has what the project needs                                        |
| **ADLC: Start Services**                           | Starts the services of the project                                                           |
| **ADLC: Stop Services**                            | Stops the services that this window started                                                  |
| **ADLC: Show Log of a Service**                    | Shows what a service wrote                                                                   |
| **ADLC: Propose Environment**                      | Makes a description from the files of the project                                            |
| **ADLC: Set Up Project or Fill Database**          | Runs the commands of the project for it                                                      |
| **ADLC: Make Environment of Its Own**              | Makes a folder with its own branch and ports                                                 |
| **ADLC: Delete Environment**                       | Deletes such a folder                                                                        |
| **ADLC: Test Local MCP Server**                    | Starts an MCP server of your organization and lists its tools, after you confirm the command |
| **ADLC: Refresh Stories**                          | Reads the stories again                                                                      |
| **ADLC: Sync Agents and Skills**                   | Sends the agents and skills of the open folder to a project                                  |
| **ADLC: Refresh Agents and Skills**                | Reads the files again                                                                        |
| **ADLC: Sign In**                                  | Signs in with GitHub in your browser, or with an access token of ADLC                        |
| **ADLC: Connect GitHub**                           | Connects the GitHub account that ADLC commits with                                           |
| **ADLC: Sign In with an Access Token**             | Signs in with a personal access token, for a computer without a browser                      |
| **ADLC: Sign Out**                                 | Revokes the token and removes it from VS Code                                                |
| **ADLC: Open Web App**                             | Opens the web app in your browser                                                            |
