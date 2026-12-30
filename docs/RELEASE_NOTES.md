# Release notes

## Not released yet

What was added after v0.1.0. Every project has it, also those that exist already, below the new tab **Insights**. None of
it needs an AI provider.

### What you can do

- **Find out why a test failed.** The page **Debug** names the most likely cause with its evidence, and the coding agent
  gets the same when a gate sends its work back. Known failures and flaky tests are recognized
  ([#153](https://github.com/Rajnish-J/ADLC/issues/153)).
- **See what an agent knows.** Each step starts with the few pieces of code, tests and decisions that matter for its task.
  The page **Context** shows them before a run, and lets you pin or leave out a piece
  ([#162](https://github.com/Rajnish-J/ADLC/issues/162)).
- **Look back at a run.** The page **Recordings** plays it back step by step, compares two runs, and tries again from any
  step with the files of that time ([#170](https://github.com/Rajnish-J/ADLC/issues/170)).
- **Compare coding agents, and set rules.** The page **Quality** has scorecards from your own runs, benchmarks with the same
  tasks for each setup, and rules that no run gets past ([#178](https://github.com/Rajnish-J/ADLC/issues/178)).
- **Test, then fix.** The new built-in workflow **Implement, test and fix** lets the results of your tests decide.

The guides are in [USAGE](USAGE.md#the-same-story-with-every-feature).

### Good to know before you update

- **Run `npm run db:migrate`, then `npm run db:seed`.** The seed adds the new workflow and updates the built-in agents.
- **Install the new version of the extension.** An older one cannot say what a run changed, so its runs are refused at the
  start, with that reason.
- **A run now needs a folder in a git repository.** Without git nobody can tell what changed, so it does not start.
- **A secret in what a run added stops the run,** in every project. New packages and risky changes are only noted, until a
  lead changes that.
- **What is recorded:** the names of tools and files, and the results of tests. Command lines, output and changes in files
  only after an owner switched that on. Nothing recorded goes to the AI provider without a second switch.
- **The choice of allowed coding agents** moved from **Settings** to **Insights → Quality → Governance**.

### Since v0.1.0, these are done

- Requests to the API, sign-in and chat are limited ([#132](https://github.com/Rajnish-J/ADLC/issues/132)).
- `develop` and `main` are protected ([#138](https://github.com/Rajnish-J/ADLC/issues/138)).

## v0.1.0: v2 replaces v1

The first release of the rebuilt ADLC. v2 is now the only code in the repository, and it needs no particular cloud
vendor. It is ready to run on your own computer. It is not ready for production yet: see
[what is still open](#open-before-production).

### What you can do

- **Plan:** projects, members and roles, stories, tasks and boards, with live updates and an audit log.
- **Run governed workflows** of agent steps, approvals and quality gates. A run survives a restart while it waits.
- **Manage agents, skills and memory** for each project, written on the platform or read from a repository.
- **Work with code:** browse, edit and commit to a linked GitHub repository.
- **Chat** with assistants that look things up and prepare changes, with any OpenAI-compatible model.
- **Use VS Code:** the extension hands the steps of a run to your coding agent, and shows your stories.
- **Sign in** with Google or GitHub, and connect the extension with a personal access token.

To set it up, follow [INSTALL](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/INSTALL.md), then
[USAGE](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/USAGE.md).

### Coming from v1

- **Nothing is carried over.** v2 has a new database, new settings and new sign-in. There is no migration of v1 data.
  Do not reuse keys from v1.
- **v1 is retired, not lost.** All of it is at the tag
  [`legacy-v1`](https://github.com/Rajnish-J/ADLC/tree/legacy-v1). Read a file with `git show legacy-v1:<path>`.
- **Support for v1's cloud vendor is gone.** The
  [removal note](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/removed-in-v2.md) lists each part and what replaces it.
- **The v1 helper scripts and agents for boards and pull requests are gone** from `.claude/`. Work is planned in GitHub
  Issues.

### Open before production

- **Requests are not limited:** the API, sign-in and chat can be called without a limit
  ([#132](https://github.com/Rajnish-J/ADLC/issues/132)).
- **Branches are not protected:** nothing enforces the checks on `develop` and `main`
  ([#138](https://github.com/Rajnish-J/ADLC/issues/138)).
- **The first organization** has to be created by hand, because only the demo data creates one.
- **Hosting is not decided,** and the API and the web app have no container image yet.

The full lists are in
[DEPLOYMENT](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/DEPLOYMENT.md#open-before-production) and the
[security review](https://github.com/Rajnish-J/ADLC/blob/v0.1.0/docs/SECURITY_REVIEW.md#open-findings).
