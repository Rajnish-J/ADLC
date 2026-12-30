# Use ADLC v2

This covers the day-to-day work on a development copy: running the services, taking a story through a run, the demo data,
changing the schema and the contracts, and running the checks. Set up the copy with [INSTALL](INSTALL.md) first. Every
command runs from `v2/` unless the text says otherwise.

## Run the services

The database is the hosted Postgres in `DATABASE_URL` ([INSTALL](INSTALL.md)), so there is nothing to start for it. Start
each service in its own terminal:

| Command | Service | Address | What it does |
| --- | --- | --- | --- |
| `npm run dev:api` | API gateway (Fastify) | `http://127.0.0.1:4000` | Everything the web app and the extension use, under `/api/v1`, with live events at `/api/v1/events`. `GET /healthz` reports the database and the orchestrator |
| `npm run dev:orchestrator` | Orchestrator (FastAPI) | `http://127.0.0.1:4100` | Drives workflow runs and writes the catalog. Only the API calls it. `GET /health` says that it is up |
| `npm run dev:web` | Web app (Next.js) | `http://localhost:3000` | The user interface. Needs the API and, to sign in, the [sign-in settings](INSTALL.md#sign-in) |

`dev:api` and `dev:web` build the shared packages first and reload when the code changes. `dev:orchestrator` runs
uvicorn with `--reload`. Each service checks its environment before it starts and lists anything missing
([ADR 0005](adr/0005-environment-loading.md)). On startup each service also logs which optional features are not
configured.

What stays off without its settings:

| Without | You cannot |
| --- | --- |
| The orchestrator | Start or continue runs, or change agents, skills and workflows. Those answer 503 or 502 |
| The `AI_*` variables | Chat, or pass a quality gate. Memory search uses keywords only |
| `REPO_CREDENTIAL_KEY` | Save a GitHub token or authorization, so only public repositories can be read, and nobody can commit |
| `GITHUB_CLIENT_*` | Commit or create branches as yourself |

### Web app

| Page | What it is for |
| --- | --- |
| Dashboard, Work items | Your stories, tasks and recent runs, across projects |
| Projects | A home for each project, with its board, workflows, agents, skills, memory, code, members, activity and settings |
| Workflows, in a project | Edit a workflow on a canvas, follow its runs, and approve or reject what a run asks |
| Insights, in a project | **Debug** shows why a test failed in a run, with the evidence, and which tests are flaky. **Context** shows what a coding agent knows before it starts (see [what an agent knows](#see-what-an-agent-knows)). **Recordings** plays a run back, compares two and tries again from a step (see [look back at a run](#look-back-at-a-run)). **Quality** shows leads and owners how good each coding agent is on your own runs (*Scorecards*), and compares two setups on the same tasks (*Benchmarks*). It shows everyone the rules that runs have to keep, what was found and which exceptions hold (*Governance*), and which coding agents may work in the project. *Environments* is still being built |
| Code | Browse and edit the files of a linked GitHub repository, save drafts, commit and create branches |
| Chat | Assistants that answer questions and prepare changes. A change happens only after you approve it |
| Account and settings | Your profile, appearance, access tokens and, for organization admins, the GitHub tokens |
| Notifications | The bell in the header tells you when an access token is created for you, or when a sign-in account is linked to yours. Revoke a token you did not make under **Settings → Access tokens** |

### VS Code extension

`npm run package:extension` builds `apps/extension/adlc-extension-<version>.vsix`. The first run downloads the packaging
tool. Install the file with `code --install-extension <file>`, or with **Extensions: Install from VSIX** in VS Code 1.101
or later.

1. Create a token in the web app under **Settings → Access tokens**.
2. Run **ADLC: Sign In** in VS Code. Enter the address of the API (`http://127.0.0.1:4000` in development), then the
   token. An address that is not on your own computer needs `https`.
3. The status bar shows the connection. **ADLC: Open Web App** opens the web app, and **ADLC: Sign Out** revokes the
   token.

The ADLC view in the activity bar then shows your **Stories**, and the **Agents and Skills** that the open folder defines.
`@adlc` in the chat of VS Code talks to the platform's assistants. The [guide of the
extension](../v2/apps/extension/README.md) has all commands, the supported coding agents, and what a run changes on your
computer.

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

## See what an agent knows

Before a step, a coding agent gets the few pieces of code, tests and decisions that most likely matter for its task. The
page **Insights → Context** of a project shows them before a run, not after it. It needs a repository linked on the
**Code** tab, and no AI provider.

| Part | What you can do |
| --- | --- |
| Try it | Pick a story, or write a task, and see what an agent would get, in groups and with a reason for each piece. **Pin** a piece to have it in every package of the story, or **Leave out** one that misleads. The page of a story has a button **Context** that leads here |
| Search | Look for functions, classes, tables, words and memory. Results open the code at the right line |
| Map | See what uses a file or a function, what it uses, and which tests cover it |
| Health | See when the code was last read, what is left out and why, and how good the packages of your runs were. Owners and leads change the settings here, and can have all code read again |

On the page of a run, each step links to exactly what it got, and to what it did with it.

Code goes to the AI provider only after an owner switches on **Also find code by its meaning** under **Health**. The page
says there how many files and pieces that is.

## Look back at a run

The page **Insights → Recordings** of a project lists what coding agents did. The pages of a run and of a story lead
there too.

| To | Do this |
| --- | --- |
| See what happened | Open a run. A failed one opens at the failure. Use the arrow keys, or **Back**, **Next** and **Next failure**. Search for a file, a command or a test |
| Show it to someone | Pick a line, then **Copy a link to this moment** |
| Find out why one run worked and another did not | Select **Compare** and pick the second run. The first difference is on top |
| Get the files of a step back | Pick the step, then **Only restore the files**. VS Code asks, then opens them in a new folder. Your open folder stays as it is |
| Start again from a step | Pick the step, then **Try again from here**, and say what to do differently. The agent may do something else this time. Plans are approved again, and gates check again |
| Keep agents from the same mistake | See **Mistakes that come back**. Add what to do instead to the memory, or improve the instructions of the agent |

- Files can be restored for 30 days, and only on the computer where the run worked. Databases, services, installed
  packages and files that git ignores, such as `.env`, do not go back.
- Command lines, output and changes in files are there only when an owner switched on their recording, under **Recording
  of runs** in the settings of the project.
- A summary of each run is written by rules. It goes to the AI provider only when you select **Write it with AI**, and
  only in a project whose owner allows that.

## Demo data

`npm run db:seed` adds:

- the organization **Demo Organization** (`demo`);
- three users: `admin@adlc.local` (organization admin), `owner@adlc.local` and `developer@adlc.local`;
- the project **Demo Project** (key `DEMO`), with the owner and the developer as members and a default board;
- the built-in agents (Planner, Implementer, Tester, Reviewer and PR Author) and the built-in workflows, such as
  **Story delivery**.

Running the seed again changes nothing, except that it updates the built-in agents and workflows to match the code. No
one can edit those in the platform. With `AUTH_MODE=dev` in `.env`, the sign-in page lets you pick one of the three users.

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

## Checks

Run these before you push. CI runs the same ones.

```bash
# TypeScript workspace, from v2/
npm run lint             # ESLint and Prettier; `npm run format` fixes formatting
npm run typecheck
npm test                 # unit tests, no database needed
npm run test:db          # database tests; needs `DATABASE_URL`, with the right to create databases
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
data. `test:e2e` does: it signs in as a seeded user and creates projects on every run.
[Smoke test](SMOKE_TEST.md) says where a failure leaves its screenshots and logs, and has the manual script for a coding
agent in VS Code.
