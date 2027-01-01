# The features of Harness in ADLC

## Overview

**Harness** is an older application of the same owner. ADLC now does what only Harness could do: several AI providers, a
better chat, MCP servers, web access, memory for a person, a coding agent of its own in VS Code, pull requests, templates
and stored values of variables. VS Code also stays signed in, and a link from the web app opens the right folder there.

- Spec: [#212](https://github.com/Rajnish-J/ADLC/issues/212), with the sub-issues
  [#213](https://github.com/Rajnish-J/ADLC/issues/213) to [#238](https://github.com/Rajnish-J/ADLC/issues/238)
- Branch: [`feat/harness-port`](https://github.com/Rajnish-J/ADLC/tree/feat/harness-port), one commit for each sub-issue
- Pull request: [#239](https://github.com/Rajnish-J/ADLC/pull/239)
- Decisions: [ADR 0015](../../adr/0015-coding-agent-in-vs-code.md), [0016](../../adr/0016-several-ai-providers.md),
  [0017](../../adr/0017-mcp-servers-and-web-access.md) and [0018](../../adr/0018-stored-values-of-variables.md)
- Where each feature went, and what to do before Harness is deleted: [What became of Harness](../../HARNESS_PARITY.md)
- Every criterion with its code and its test: [traceability](traceability.md)

**Six issues stay open:** #220, #231, #236, #237, #238 and the spec. In each of the first five, one point needs a real service
or a real VS Code window, and nobody tried it yet. See [what is not done](#what-is-not-done).

## What was built

Paths are in `v2/`.

| Sub-issue | Commit | What it added |
| --- | --- | --- |
| #213 Decisions | `1e56078` | ADRs 0015 to 0018, the threat model, and the code of Harness at the tag `legacy-harness` |
| #214 Providers | `5c3e898` | `apps/api/src/ai/`: stored providers with encrypted keys, the model catalog, and the guard for addresses in `net/` |
| #215 Providers page | `6c46333` | **Settings → AI providers**, and a model picker with size and price |
| #216 Answers | `ff89a73` | Markdown, details of tool calls, tokens and time, and export |
| #217 Chats | `1a8ec7a` | Pin, delete and rate. A note reaches the next answers |
| #223 Memory | `b5cb8b1` | Memory of a person and of one chat, which only that person sees |
| #219 MCP servers | `3acd7a6` | `apps/api/src/mcp/` for remote servers, `apps/extension/src/mcp/` for local commands |
| #218 Attach | `978c688` | Agents, skills, servers and tools in a chat, and the modes normal, ask first and chat only |
| #220 Tools page | `d7909da` | **Settings → MCP servers** and **Settings → Tools**, with a switch for each tool and group |
| #221 Picking tools | `cf29b3e` | From 25 tools on, only those that a message needs go to the model |
| #222 Web | `a56be4f` | Reading a page and searching, off at first, with a list of allowed domains |
| #224 Insights | `ca1f276` | Where memory comes from, what is used, and a preview of what an assistant gets |
| #225 Agent loop | `7d2662c` | The coding agent in `apps/extension/src/agent/`, and its access to models through the API |
| #226 File tools | `37091f3` | One guard for every path, edits, patches and search |
| #227 Code tools | `f97da4d` | Outline, symbols, references and project overview. The parser moved to `packages/code` |
| #228 Commands and git | `0cff739` | A yes for each command, and no way to push, reset or delete |
| #229 Runs and chat | `59976e4` | **ADLC** as the coding agent of a run, and `@adlc /code` in the chat |
| #230 Workflow steps | `36bbe4c`, `82826cc` | Prompt, tools, model, limit, going on after an error, and a form for conditions |
| #231 Pull requests | `3472749` | Open, list and merge on the page **Code**, as the person |
| #232 Repositories | `bf05b73` | A list to pick from, and the ZIP of a branch |
| #233 Templates | `17ffe29` | **ADLC: New Project from Template**: blank, FastAPI, Next.js and Python command |
| #234 Stored values | `e3f05e6` | Encrypted values of variables, import of `.env` text, and filling in the file in VS Code |
| #235 Overview pages | `2b13c33` | Projects as a table, **Settings → Status**, and one rule for the cursor |
| #237 Sign-in | `a910616` | Sign in to VS Code through the browser, without an end date |
| #238 Links | `7c9cd2e` | **Open in VS Code** on projects, stories and runs |
| #236 Checks | `ae853bf`, `796dfc2` | Two tests through all features, the parity table, the security review, and turning a chat into a project |

## How the parts fit

```mermaid
flowchart LR
  subgraph Browser
    W[Web app]
  end
  subgraph VSCode[VS Code]
    A[Coding agent] --> G[Path guard, questions]
    L[Local MCP servers]
  end
  W --> API
  A -->|code, only with codeToAi| API
  API -->|guarded addresses| P[AI providers]
  API -->|guarded addresses| M[Remote MCP servers]
  API -->|guarded addresses| S[Web pages and search]
  API --> D[(Postgres, secrets encrypted)]
  A --> L
```

| Part | Code |
| --- | --- |
| One client for all AI providers | `apps/api/src/ai/`: `providers.ts`, `models.ts`, `client.ts` |
| Every request to an address that a person typed | `apps/api/src/net/`: `addresses.ts`, `guardedFetch.ts` |
| Which tools a chat gets | `apps/api/src/chat/toolset.ts`, then the switches in `tools/` and the picking in `chat/select/` |
| The loop of the coding agent, which does not know VS Code | `apps/extension/src/agent/loop.ts`, with the window in `editor.ts`, `ask.ts` and `session.ts` |
| Reading code, for the index and for the agent | `packages/code/` |
| Sign-in of a computer | `apps/api/src/auth/computers.ts`, `apps/extension/src/platform/` |
| Tables | Migrations `0030` to `0040` in `apps/api/migrations/` |

## Decisions

The owner decided these:

| Question | Decision |
| --- | --- |
| Is the yes for evidence also a yes for code? | No. `codeToAi` is a setting of its own, and off at first |
| Who adds keys of AI providers and MCP servers? | Organization admins |
| Who uses stored values? | Developers and up, only from VS Code. Leads and up change them |
| What about a chat that becomes a project? | Built, both by hand and as a proposal of the assistant |
| Tokens for code hosts other than GitHub? | Left out |

Also good to know:

- **Keys stay on the server.** The extension asks the API for an answer and never sees a key or the address of a provider.
- **A tool that does not say what it does counts as one that changes something**, so it needs a yes.
- **A computer stays signed in until somebody removes it.** That was asked for. **Settings → Access tokens** points out the
  ones that were not used for 90 days.
- **The ZIP holds every file that is committed**, also one that should not have been.
- **The API cannot prove that a request comes from the extension.** A developer with a token could fetch stored values without
  VS Code. They may see them anyway, and each fetch is in the audit log.

## How to set it up and use it

1. Run `npm ci` and `npm run db:migrate` in `v2/`. The migrations only add.
2. To store keys, credentials or values, set `REPO_CREDENTIAL_KEY`. Without it, nothing of that can be saved, and the rest works.
3. Set `AI_ALLOW_PRIVATE_ADDRESSES=true` only for a model server in your own network.
4. For pull requests, give the GitHub App **Pull requests: read and write** and the event **Pull request**. The owner of each
   installation has to accept that.
5. Package the extension again and install it. Older sign-ins work until their end date.

The guides are in [USAGE](../../USAGE.md): [add an AI provider](../../USAGE.md#add-an-ai-provider),
[use the coding agent](../../USAGE.md#use-the-coding-agent-of-adlc),
[connect an MCP server](../../USAGE.md#connect-an-mcp-server), [set up a chat](../../USAGE.md#set-up-a-chat) and
[open and merge a pull request](../../USAGE.md#open-and-merge-a-pull-request).

## Traceability

176 of 183 criteria have code and a passing test or check. The full table is in [traceability.md](traceability.md).

## What is not done

| Issue | Criterion | What to do |
| --- | --- | --- |
| #236 | One full story with a real AI provider | Follow the [script for every feature](../../SMOKE_TEST.md#script-every-feature) and write down what you find |
| #231 | A pull request opened and merged in a real test repository | Give the GitHub App the new permission, then do it once |
| #220 | The GitHub server through the guided setup | Needs a token of GitHub. The test uses a stand-in |
| #237 | Connected after a restart of VS Code and of the computer | Sign in, restart both, and look at the status bar |
| #238 | One click with VS Code closed | Close VS Code and use **Open in VS Code** on a story |
| #212 | Every feature works, and the links into VS Code | Follows from the five above |

## Test report

2027-01-01. From CI, for commit `3980656`.

| Check | Result |
| --- | --- |
| Lint, types and unit tests on Linux | 4,032 passed, 2 skipped |
| Database tests | 880 passed |
| Unit tests on Windows | 1,430 passed, 5 skipped |
| `pytest`, `ruff` and `mypy` | 836 passed, no type errors |
| Tests of the templates | 4 passed |
| Browser tests | 46 passed (9 min) |
| `docs:lint`, `vendor:check`, secret scan and dependency audit | Passed |

CI found two things that did not show before, and both are fixed: three type errors in the orchestrator (`82826cc`), and a
test that did not wait for the end of a download (`c4df3d6`).

Two tests can fail on the developer's computer and pass in CI: `quality.db.test.ts` measures a query against a database that
is far away, and `benchmarks.test.ts` makes a symbolic link, which Windows does not allow to everybody.

Run a test again from `v2/`, for example `npx vitest run apps/extension/src/agent`. The files `*.db.test.ts` need
`DATABASE_URL`.

## Known limitations and follow-ups

- **Nothing was tried with a real AI provider, MCP server, search service, GitHub App or VS Code window.** The tests use
  stand-ins. How well a real model picks tools or writes code is not known.
- **The result of picking tools is measured only for the part that works by words:** in 18 of 38 example messages, and the
  needed tool was always there. The other 20 go to a model, whose picks were not measured.
- **Ten points are missing before this is ready for production**, such as deleting an account and email. They are in
  [What became of Harness](../../HARNESS_PARITY.md#production-readiness), and have no issues yet.
- **Harness itself is not deleted.** Only the owner does that, after the
  [list of things to save](../../HARNESS_PARITY.md#before-the-harness-repository-is-deleted).
