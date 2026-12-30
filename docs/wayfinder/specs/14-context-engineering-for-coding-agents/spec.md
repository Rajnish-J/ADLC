---
issue: 162
title: "[Spec] Context engineering for coding agents"
url: https://github.com/Rajnish-J/ADLC/issues/162
state: closed
labels: [spec]
assignees: []
parent: "#1 Wayfinder map - v2 greenfield rebuild of the SDLC platform (Azure-free)"
blocked_by:
  - "#151 [Common] Tool groups for coding agents in the extension"
  - "#152 [Common] Navigation and page frame for the new project pages"
  - "#172 [Recorder] Capture tool calls, commands and file changes"
blocking: []
---

# [Spec] Context engineering for coding agents

> Generated from GitHub issue [#162](https://github.com/Rajnish-J/ADLC/issues/162). Do not edit here: edit the issue, then run `node docs/wayfinder/sync.mjs`.

## User story

As a developer who works with a coding agent, I want each step to start with the right files, tests and decisions so that the agent understands our codebase without reading all of it.

## Goal

For a task, find the small part of the repository and of the project's knowledge that matters, say why each piece is there, and hand it to the agent within a size it can use.

**The problem today.** A step gets its task, the plan and its skills. What the codebase looks like, the agent finds out by searching. That costs time and tokens in every run, and it misses things: the second place that calls a function, the test that has to change, the decision from last month.

## In scope

- an index of the linked repository: symbols, imports, calls, tests, routes and tables
- search by words, by meaning and by relation, joined into one ranking
- context packages: the pieces for one task, with reasons, within a budget
- packages for the steps of a run, automatically, and tools to ask for more
- measuring how good the packages are
- a Context page

## Out of scope

- a chat about the codebase; the existing assistants can use the search later
- editing code
- repositories that are not linked to a project
- a graph database; Postgres does this
- understanding every language; the first version starts with a few

## Specification

**Local database:** use the hosted Postgres in `DATABASE_URL` (`v2/.env`). Do not use Docker or Docker Desktop without the owner's permission. CI keeps its own Postgres service.

### How it feels to use

A developer starts a run for *DEMO-12 Retry failed payments*. The agent's first step comes with this:

```text
Context for DEMO-12, 9 pieces, about 6,200 of 8,000 tokens

Change here, most likely
  src/payments/service.ts:20-88     PaymentService.charge()    matches "payment", "failed"
  src/payments/routes.ts:12-40      POST /api/payments         calls PaymentService.charge

Know about
  src/jobs/queue.ts:5-31            enqueue()                  used for retries in src/mail
  db/schema.ts:210-238              payments table             read by PaymentService

Tests
  src/payments/service.test.ts      covers PaymentService      changed together 7 times

Decisions
  "Payments are idempotent by request key"                     memory, pinned

Left out for size: 4 pieces. Ask with adlc_get_context.
```

Every line says **why** it is there. On the Context page, the same package can be looked at before a run starts, and a person can pin or remove pieces.

### The index

- It is built from the repository copy that the platform already keeps (`repo_files`, `repo_blobs`), after each sync, only for blobs that are new. A blob is indexed once, whatever branch has it.
- For each file: symbols with their lines, imports, calls where they can be known, and pieces of code with an embedding.
- Between files: imports, "is tested by", route to handler, table to its users, and "often changed together" from the git history.
- Files with a language we do not parse are still found by words and by meaning.
- Files that look like secrets are never stored today, and so never indexed.

### Finding what matters

1. Understand the task: words, names of symbols and paths, and the kind of task (new feature, fix, refactoring).
2. Search by words, by meaning, by symbol and in memory. Join the rankings as memory search does (reciprocal-rank fusion).
3. Follow relations from the best hits, one or two steps far, with less weight at each step.
4. Fill the budget: signatures before bodies, no piece twice, something from each group.
5. Give every piece its reason and its place (path, lines, commit).

No AI provider is needed for steps 2 to 5. Without an embedding model, the search by meaning is left out and the package says so.

### Fresh or stale

The index knows the last sync, not what is on the developer's disk. The extension compares the hash of each file with the disk before it hands a package over. A changed file is marked, and its lines are read from the disk.

### Tools for coding agents

| Tool | What it does |
|---|---|
| `adlc_get_context` | A package for a question or a task, within a budget |
| `adlc_find_code` | Finds symbols or code by name, words or meaning |
| `adlc_get_dependencies` | What uses this, what does it use, and which tests cover it |

### Linked with the workflow

- Every agent step can have a package. In the editor, a step has a setting: *automatic* (default), *off*, or a budget of its own.
- The reviewing step gets another package than the implementing one: the changed files, what uses them, and their tests.
- The run stores which package a step got. Recordings show it, and Quality can compare runs with and without it.
- A diagnosis from #153 [Spec] Agentic testing and debugging can ask for what surrounds a line in a stack trace.

### The Context page

`/projects/KEY/context` has four parts: **Try it** (write a task or pick a story, see the package and the reasons), **Search**, **Map** (one file or symbol with its neighbours) and **Health** (what is indexed, how fresh, languages, problems, quality).

### Who may do what

Whoever may see the project's code may search and see packages. Leads and owners change settings and rebuild the index.

## Acceptance criteria

- [ ] The page is there in every project, also in one that was just created.
- [ ] After a sync, only new content is indexed, and the page says when that was.
- [ ] A package stays within its budget, and each piece has a reason and a place that is right.
- [ ] An agent step of a run gets its package without asking.
- [ ] A file changed on disk is never given out as if the index were current.
- [ ] Search works without an AI provider, by words and relations.
- [ ] On the evaluation set, at least 80% of the files that really had to change are in the package.
- [ ] A person never gets code from a project they may not see.

## Tasks

- [ ] #163 [Context] Research code parsing and retrieval
- [ ] #164 [Context] Code index schema and contracts
- [ ] #165 [Context] Indexer that follows each sync
- [ ] #166 [Context] Search, ranking and context packages
- [ ] #167 [Context] Context for the steps of a run, endpoints and tools
- [ ] #168 [Context] Measure how good the context is
- [ ] #169 [Context] Context page

## Risks and open questions

- A wrong package can mislead more than none. Reasons, the evaluation set and the *off* setting are there for that.
- Embedding a large repository costs money. The page shows the size before the first build, and code embeddings are a switch of their own.
- Code goes to the embedding provider. That is a decision for each project, off until an owner switches it on.
- Text in the repository can hold instructions. A package marks its content as data and names the source.
- The platform has files only for branches that were opened. A run on a new branch uses the default branch, plus the check against the disk.


---
_Generated by [Claude Code](https://claude.ai/code)_
