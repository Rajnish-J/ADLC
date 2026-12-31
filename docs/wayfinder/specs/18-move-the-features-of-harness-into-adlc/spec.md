---
issue: 212
title: "[Spec] Move the features of Harness into ADLC"
url: https://github.com/Rajnish-J/ADLC/issues/212
state: open
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by: []
blocking: []
---

# [Spec] Move the features of Harness into ADLC

> Generated from GitHub issue [#212](https://github.com/Rajnish-J/ADLC/issues/212). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As the owner of ADLC and Harness, I want everything that only Harness can do to be in ADLC so that I maintain one repository and can delete the other.

## Goal

ADLC does everything Harness does, in the way ADLC works: with roles, approvals, an audit log and encrypted secrets. After the last sub-issue, nothing is lost when the Harness repository is deleted.

**This is a rewrite, not a copy.** Harness runs its coding agent in Python, on the server, for one person without sign-in. ADLC has many people, and code is worked on in VS Code. The Harness code and its tests show the behaviour to keep. They are not files to paste.

## In scope

- **Models:** provider keys in the app, a model catalog, a better model picker
- **Chat:** Markdown, tool details, usage, copy and export, pin, delete, rating, attaching agents, skills and tools, modes
- **Tools:** MCP servers, a Tools page, automatic tool selection, reading web pages and searching the web
- **Memory:** personal and conversation memory, an insights page
- **A coding agent of ADLC's own in VS Code:** agent loop, file, patch, search, code reading, command and git tools
- **Workflows:** prompt, tools, model, step limit and error handling for each agent step, a form for conditions
- **Repositories and projects:** pull requests, a repository picker, ZIP download, starter templates, stored values of environment variables, a table of projects, a status page
- **VS Code extension** (added by the owner, not from Harness): sign in once and stay signed in, open VS Code from a link

## Out of scope

- Server checkouts and a Docker container for each project. The owner decided that the coding agent works in VS Code.
- Version history, snapshots, deployments and preview addresses. Harness only shows menus for them. They were never built.
- The branch ledger workflow and the commit and pull request skills of Harness. ADLC has its development log, `/feature-commit` and `/ship-check`.
- Data in the Harness database, such as chats, memories and saved agents. Only features move.
- What both already have: projects, the agent and skill catalog, the workflow canvas, project memory with search, chat with approvals, the code browser with commits and branches, encrypted GitHub tokens, themes and demo data.

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### Decisions of the owner

| Question | Decision |
|---|---|
| Where does the coding agent work? | In VS Code, through the ADLC extension |
| Are values of environment variables stored? | Yes, encrypted. This replaces the "names only" rule of ADR 0014 |
| How long does a sign-in in VS Code last? | It stays until the person signs out or it is removed |
| How does work start in VS Code? | From a link. The extension starts by itself |

#213 writes them down as ADRs, together with the decisions that follow from them.

### Words

In ADLC, "harness" already means a coding agent such as Claude Code or Copilot. The old application is always called **Harness**, with a capital letter, and its sub-issues start with `[Port]`. The two that are not from Harness start with `[Extension]`.

### Rules for every sub-issue

- Permissions are checked in the API with `v2/packages/contracts/src/rbac.ts`. Hiding a button is not a check.
- Every stored secret uses the cipher in `v2/apps/api/src/repos/cipher.ts`. A secret never goes back to a client, into a log, the audit log, evidence or a prompt.
- One client talks to AI providers (`v2/apps/api/src/ai/client.ts`, ADR 0007). No vendor SDKs.
- Changes made by an assistant or agent need the approval they need today. Nothing in this spec weakens that.
- Code goes to an AI provider only when the owner of the project allowed it.
- Existing chats, workflows, runs and settings keep working without anyone changing them.
- Each new boundary updates `docs/THREAT_MODEL.md` in the same pull request.

### Reading the Harness code

#213 stores the Harness code in this repository under the git tag `legacy-harness`. Read a file with `git show legacy-harness:<path>`. `v2/` never imports it. Paths in the sub-issues that start with `backend/` or `frontend/` are Harness paths.

### Order

1. The decisions (#213) come first. #216, #232, #233, #235 and #237 do not wait for them.
2. Models (#214) open the coding agent (#225 to #229) and automatic tool selection (#221).
3. MCP servers (#219) open attaching (#218) and the Tools page (#220).
4. Signing in once (#237) opens the links into VS Code (#238).
5. The end-to-end test and the parity check (#236) come last.

## Acceptance criteria

- [ ] Every feature under "In scope" works in ADLC, and the parity check in #236 has no open row.
- [ ] A person without the right role cannot use any of the new features through the API.
- [ ] No secret stored by the new features can be read back by a client.
- [ ] Workflows, chats and runs from before this spec still work.
- [ ] ADLC works without any of the new settings: no provider keys, no MCP servers, no web access.
- [ ] A person signs in to VS Code once, and a link from the web app opens the right folder there.
- [ ] The Harness code can be read in this repository after the Harness repository is gone.

## Tasks

- [ ] #213 [Port] Record the decisions, and keep the Harness code for reference
- [ ] #214 [Port] Provider keys and model catalog
- [ ] #215 [Port] Providers page and a better model picker
- [ ] #216 [Port] Readable answers: Markdown, tool details, usage, export
- [ ] #217 [Port] Pin, delete and rate chats
- [ ] #218 [Port] Attach agents, skills and tools to a chat
- [ ] #219 [Port] MCP servers: registry and connections
- [ ] #220 [Port] MCP page and Tools page
- [ ] #221 [Port] Automatic tool selection
- [ ] #222 [Port] Read web pages and search the web
- [ ] #223 [Port] Personal and conversation memory
- [ ] #224 [Port] Memory insights page
- [ ] #225 [Port] Coding agent: agent loop and access to models
- [ ] #226 [Port] Coding agent: file, patch and search tools
- [ ] #227 [Port] Coding agent: code reading and project overview tools
- [ ] #228 [Port] Coding agent: command and git tools
- [ ] #229 [Port] Coding agent: use it in runs and in the VS Code chat
- [ ] #230 [Port] More settings for a workflow step
- [ ] #231 [Port] Open, list and merge pull requests
- [ ] #232 [Port] Pick a repository from a list, download as ZIP
- [ ] #233 [Port] Starter templates for new projects
- [ ] #234 [Port] Stored values of environment variables
- [ ] #235 [Port] Projects table, platform status page, pointer cursor
- [ ] #237 [Extension] Sign in to VS Code once and stay signed in
- [ ] #238 [Extension] Open VS Code from a link, ready to work
- [ ] #236 [Port] End-to-end test, parity check and retiring Harness

## Risks and open questions

- **Size.** Seven of the sub-issues are large. Each has to fit one agent session. Split one before starting it when it does not.
- **Parts of Harness never ran for real.** No pull request, merge or push from Harness ever reached GitHub, and no model ever chose to use its memory tool. Those parts are tested here as new work.
- **An agent with commands on a developer's computer** is the largest new risk. The path guard, the confirmation of exact commands and the trusted folder are not optional.
- **Text from web pages and MCP servers** can carry instructions for the model. It is data, never a command.
- **Do not delete the Harness repository before #236 is closed.**

---
_Generated by [Claude Code](https://claude.ai/code)_
