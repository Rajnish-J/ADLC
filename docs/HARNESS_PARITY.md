# What became of Harness

ADLC took over the features of **Harness**, an older application of the same owner
([#212](https://github.com/Rajnish-J/ADLC/issues/212)). This page says where each feature is now, which ones were left
out and why, and what to do before the Harness repository is deleted. It was made for
[#236](https://github.com/Rajnish-J/ADLC/issues/236).

The code of Harness is in this repository at the tag `legacy-harness`. Read a file with
`git show legacy-harness:<path>`, for example `git show legacy-harness:README.md`.

## How to read the tables

| State | Meaning |
| --- | --- |
| Done | ADLC does it |
| Different | ADLC reaches the same goal in another way. The row says how |
| Left out | The owner agreed to it in [#212](https://github.com/Rajnish-J/ADLC/issues/212) |
| **Open** | ADLC does not do it, and the owner has not decided yet |

**Checked with** names the test. Names that end with `.spec.ts` are browser tests in `v2/e2e/` against the running web app,
API and orchestrator. The others run the code of the extension or the API without the running application: *journey* is
`v2/apps/extension/src/journey.test.ts`, with a stand-in for VS Code. AI providers, MCP servers and GitHub were stand-ins in
all of them. What was never tried with the real thing is [below](#never-tried-with-the-real-thing).

## Open rows

| Feature of Harness | What ADLC does today | Proposal |
| --- | --- | --- |
| A chat can become a new project. The assistant proposes one, or the person picks **Open as project** | A project is made on the **Projects** page or from a template in VS Code. A chat can then be moved to it by hand | Leave out: three clicks do the same, and the files that Harness moved along do not exist in an ADLC chat |
| The assistant proposes to move a chat to a project that exists | The person picks the project at the top of the chat. Nothing proposes it | Leave out, or add it as another card like the one that attaches things |
| Tokens for code hosts other than GitHub, and for anything else | Only GitHub ([ADR 0009](adr/0009-github-integration.md)) | Leave out: Harness stored these tokens, but could not test them, and no project could use them |

## Models

| Feature of Harness | State | In ADLC | Checked with |
| --- | --- | --- | --- |
| Keys of AI providers, with a test, a base address and more models | Done | **Settings → AI providers** | `providers.spec.ts`, `new-features.spec.ts` |
| Model catalog and picker | Done | In each chat, with description, size and price | `providers.spec.ts` |
| Model of an agent | Done | On the page of the agent, and for one step of a workflow | `workflow-settings.spec.ts` |

## Chat

| Feature of Harness | State | In ADLC | Checked with |
| --- | --- | --- | --- |
| Markdown, colored code, copy, export of the transcript | Done | **Chat** | `answers.spec.ts` |
| Details of tool calls, tokens and time of an answer | Done | **Chat** | `answers.spec.ts` |
| Pin, delete, rate with a note | Done | **Chat** | `chat-upkeep.spec.ts` |
| Attach agents, skills, MCP servers and tools, with the keyboard too | Done | `/` or **+** in a chat, **Use in chat** on other pages | `chat-setup.spec.ts` |
| Modes Auto, Manual and Chat | Done | Normal, ask first and chat only | `chat-setup.spec.ts` |
| Approval of changes | Done | It was there before | `code-chat.spec.ts` |
| Question before an MCP server is used that is not attached | Done | A card in the chat | API test `selection.db.test.ts` |
| Reading the other chats of a project | Different | An assistant reads only chats of the same person, because ADLC has many people | API test `personal.db.test.ts` |
| Files that an assistant writes | Different | An assistant in the web app prepares a draft of a file. The agent in VS Code changes files | `code-chat.spec.ts`, journey |

## Tools

| Feature of Harness | State | In ADLC | Checked with |
| --- | --- | --- | --- |
| MCP servers, remote and as a local command | Done | **Settings → MCP servers**. VS Code starts local commands, never the server | `mcp-tools.spec.ts`, extension tests in `src/mcp/` |
| Guided setup of the GitHub server | Done | **Settings → MCP servers** | `mcp-tools.spec.ts` |
| Page with all tools, and a switch for each tool and group | Done | **Settings → Tools** | `mcp-tools.spec.ts` |
| Choosing the tools for a question, `request_tools` | Done | From 25 tools on. It can be switched off for a chat | `chat-setup.spec.ts` |
| Reading a web page, searching the web | Done | Off until an organization admin switches it on | `web-access.spec.ts` |

## Memory

| Feature of Harness | State | In ADLC | Checked with |
| --- | --- | --- | --- |
| `remember`, for a person and for one chat | Done | **Memory → Yours** | `personal-memory.spec.ts`, `new-features.spec.ts` |
| Add, change, pin, delete | Done | **Memory → Yours**, and the memory of a project | `personal-memory.spec.ts`, `catalog-memory.spec.ts` |
| Insights, and a preview of what an assistant gets | Done | **Memory → Insights** of a project | `memory-insights.spec.ts` |

## Coding agent

In Harness, the agent works on the server. In ADLC, it works in VS Code: `@adlc /code` in the chat, or **ADLC** as the
coding agent of a run.

| Feature of Harness | State | In ADLC | Checked with |
| --- | --- | --- | --- |
| The loop, with a limit, a stop and approvals | Done | `v2/apps/extension/src/agent/` | journey, `loop.test.ts` |
| Read, write, edit, move, copy and delete files, patches, several edits at once | Done | Same tools, and each change is shown first | `files.test.ts`, journey |
| Search in files and by name | Done | `search_files`, `glob_files` | `search.test.ts` |
| Outline, symbols, definitions, references, imports | Done | Same tools | `code.test.ts` |
| Overview of the project, dependencies, statistics | Done | Same tools | `project.test.ts` |
| Run commands, tests, lint, build, type check, format | Done | The commands come from the [environment](adr/0014-environments-of-a-project.md) of the project | `commands.test.ts`, journey |
| git: status, diff, log, show, blame, add, commit, branch, stash | Done | Same tools. The agent cannot push. The person does | `git.test.ts`, journey |
| Agents with a prompt, a model and a list of tools | Done | **Agents** in a project. It was there before | `catalog-memory.spec.ts` |
| Agents with their own skills, MCP servers and limit of turns | Different | A workflow step gives an agent its skills and its limit. Servers are named in the list of tools | `workflow-settings.spec.ts` |

## Workflows

| Feature of Harness | State | In ADLC | Checked with |
| --- | --- | --- | --- |
| Canvas with agent and condition steps | Done | **Workflows**. It was there before | `workflow-settings.spec.ts` |
| Prompt, tools, model, limit and error handling of a step | Done | The panel of the step | `workflow-settings.spec.ts` |
| Form for conditions | Done | The panel of the condition | `workflow-settings.spec.ts` |
| Start a run from the page, and follow it | Different | VS Code starts a run, because the agent works there. The page follows it | `runs.spec.ts`, journey |

## Projects and repositories

| Feature of Harness | State | In ADLC | Checked with |
| --- | --- | --- | --- |
| Link a GitHub repository, with a list to pick from | Done | **Code** in a project | API tests in `repos/` |
| File tree, editor, commit, branches | Done | **Code**. It was there before | `code-chat.spec.ts` |
| Open and merge a pull request | Done | **Code**, and the page of a run that is complete | API test `pullRequests.db.test.ts` |
| Download as ZIP | Done | **Code** | API tests in `repos/` |
| Templates: blank, FastAPI, Next.js, Python command | Done | **ADLC: New Project from Template** in VS Code | journey, `npm run test:templates` |
| `devcontainer.json` | Done | An option of the template. ADLC never starts a container | `npm run test:templates` |
| Variables of the environment with import of `.env` text | Done | **Insights → Environments** | `stored-values.spec.ts` |
| Table and cards, archive | Done | **Projects** | `overview.spec.ts`, `members.spec.ts` |
| Delete a project for good | Different | A project is archived. Its audit log has to stay | `members.spec.ts` |
| Editor in the browser for the checkout on the server | Left out | VS Code. **Open in VS Code** on the pages of a project, a story and a run | `open-in-vscode.spec.ts` |

## Settings and the rest

| Feature of Harness | State | In ADLC | Checked with |
| --- | --- | --- | --- |
| State of the system, and its limits | Done | **Settings → Status**, for organization admins | API tests in `platform/` |
| Light and dark | Done | **Settings → Appearance**. It was there before | — |
| Demo data | Done | `npm run db:seed`, see [USAGE](USAGE.md#mock-or-real-data) | every browser test |

## Left out

The owner agreed to these in [#212](https://github.com/Rajnish-J/ADLC/issues/212):

- **Checkouts on the server, and a container for each project.** The coding agent works in VS Code.
- **Version history, snapshots, deployments and preview addresses.** Harness only had the menus.
- **The branch ledger, and the skills for commits and pull requests.** ADLC has its development log, `/feature-commit` and
  `/ship-check`.
- **The data in the Harness database.** Only features moved.

## Never tried with the real thing

Nothing here was available on the computer where this was built. Try each once before you rely on it.

- **A story from start to end with a real AI provider.** [#236](https://github.com/Rajnish-J/ADLC/issues/236) asks for it.
  How well a real model picks tools, remembers and writes code is not known.
- **Opening and merging a pull request at GitHub**, and the list of repositories. The GitHub App needs the permission
  **Pull requests: read and write** and the event **Pull request**.
- **Real MCP servers, and real web search** with Brave or Tavily.
- **VS Code itself:** the sign-in through the browser, links into VS Code, approval questions and the view of changes ran
  with a stand-in, and only on Windows.

## Production readiness

Harness had a list of 20 points in `docs/PRODUCTION_READINESS.md`. These also hold for ADLC. They are not issues yet.

| Point | In ADLC |
| --- | --- |
| Onboarding | Nothing leads a new person through the first steps. The first organization is [made by hand](DEPLOYMENT.md#open-before-production) |
| Account deletion | Not built, as the [security review](SECURITY_REVIEW.md#built-later-so-not-reviewed) says |
| Loading states | Pages have no `loading.tsx`, so a slow page shows nothing until it is ready |
| Error states | `error.tsx` covers the signed-in pages. There is no `global-error.tsx`, and no page of our own for an address that does not exist |
| Network states | The web app does not say when the browser is offline |
| Notifications | Only in the web app. No email |
| Crash reporting | Errors are in the log of each service. Nothing collects them or tells anyone |
| Analytics | None. Decide first whether ADLC should have any |
| Accessibility | The browser tests find things by role and name, and parts were checked by hand. Neither the linter nor a test looks for problems, for example with axe |
| Privacy | No page says what is stored about a person, for how long, and what goes to an AI provider |

The other ten hold for ADLC (sign-in, permissions, stored data, empty states, phones, tests of whole flows) or do not apply
to it (passwords, email checks, payment, beta testers).

## Before the Harness repository is deleted

**Only the owner deletes it**, after [#236](https://github.com/Rajnish-J/ADLC/issues/236) is closed. No agent does it. The
facts are from 2027-01-01.

| # | What | State |
| --- | --- | --- |
| 1 | Decide the [open rows](#open-rows) | To do |
| 2 | Branches | Nothing to keep: every local and remote branch is part of `main`, and `main` is the tag `legacy-harness`. There are no open pull requests or issues, no releases, and the wiki has no pages |
| 3 | The stash `stash@{0}`, "WIP on fix/chat-delete" | Only on the owner's computer: 38 files, mostly mouse pointers and the skill that prepares pull requests. Look with `git stash show -p stash@{0}`, then keep or drop it |
| 4 | `backend/.env` and `frontend/.env` | Only on the owner's computer, not in git. They hold the keys of AI providers, `DATABASE_URL` and `CREDENTIALS_ENCRYPTION_KEY` |
| 5 | Data in the Harness database | Does not move. Export what you want to keep: saved agents, skills, workflows, chats and memories. Stored tokens and keys can only be read with `CREDENTIALS_ENCRYPTION_KEY` |
| 6 | Files in `backend/workspace` | Work of the agent that was never pushed is only there |
| 7 | A copy in one file | `git bundle create harness.bundle --all` in the Harness folder. It includes the last stash. Keep it outside GitHub |
| 8 | After the deletion | Revoke the keys and tokens that only Harness used, and delete its database |

Pull requests and their comments are deleted with the repository, and are not in the bundle. A tag keeps the code and its
history, which a fresh clone of ADLC confirmed.
