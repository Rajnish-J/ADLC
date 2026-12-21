# Wayfinder: the v2 plan

This folder is a **read-only local copy** of the v2 plan. The plan itself lives in GitHub Issues on
`Rajnish-J/ADLC`, and GitHub is the source of truth. Everything here except this README and
`sync.mjs` is generated.

```sh
node docs/wayfinder/sync.mjs   # refresh after any issue changes (needs `gh auth login`; ~1 min)
```

## How the plan is organised

```
map.md                  #1   the map: destination, rules, open questions, out of scope
execution-plan.md       #75  iterations and the order to work things in
epics/
  01-foundation-.../
    README.md                the epic: a short summary and its child tickets
    spec.md                  the spec: the source of truth for scope and acceptance criteria
    tasks/02-....md          delivery tasks (sub-issues of the spec), each one agent session
  ...
  11-research-.../
```

Every file starts with front-matter giving the issue number, URL, state, parent, and the tickets it
is **blocked by** and **blocking**.

| # | Epic | Spec | Tasks |
|---|---|---|---|
| 01 | Foundation and developer platform | #64 | #2 to #5 |
| 02 | Data model and shared contracts | #65 | #6, #7, #8, #51 |
| 03 | Authentication and identity | #66 | #9 to #16 |
| 04 | AI assistants and model provider | #67 | #17, #18, #52 |
| 05 | API gateway | #68 | #19 to #26 |
| 06 | Orchestrator and workflow engine | #69 | #27 to #32 |
| 07 | Web application | #70 | #33 to #39 |
| 08 | GitHub repository integration | #71 | #40, #41 |
| 09 | VS Code extension | #72 | #42 to #44 |
| 10 | Launch, security and Azure removal | #73 | #45 to #48 |
| 11 | Research and technical spikes | #74 | #49, #50 |

## Order of work

Follow the blocker graph: Foundation, then Data, then Auth, then AI and API, then Orchestrator, Web,
Repos and Extension, then Launch. Start with:

1. **Research #49** (GitHub auth and token strategy) and **#50** (LangGraph Postgres checkpointing and
   OpenAI-compatible providers). They unblock #11, #29 and #40.
2. **#2 Scaffold the v2 monorepo and toolchain.** It creates `v2/` and unblocks most of the
   Foundation tasks.

The iteration dates in `execution-plan.md` started on 2026-12-07 and have slipped. Re-date them on
GitHub before relying on them.

## Working a task

1. Read the epic's `spec.md` first, then the task.
2. Claim the task on GitHub by assigning it to yourself.
3. Build it under `v2/`, meeting every acceptance criterion. Every task comes with tests. Tasks that
   touch a boundary (auth, RBAC, repo tokens, orchestrator) also come with an ADR in `docs/adr/` or a
   doc update.
4. Close the issue. If it settled a decision, add a one-line entry to *Decisions so far* in the map
   (#1).
5. Run `node docs/wayfinder/sync.mjs`.

## Rules from the map

- `v2/` never imports old code. v1 was deleted from the working tree. Read it with
  `git show legacy-v1:<path>` (for example `git show legacy-v1:apps/api/src/db/schema.ts`) or
  `git checkout legacy-v1 -- <path>` into a scratch folder.
- Cloud direction: the product is moving from "Azure-free" to **cloud-agnostic** (Azure, AWS and GCP
  pluggable). Which layers become pluggable is still an open question on the map. Until it is settled,
  specs that say "Google/GitHub only" or "GitHub only" describe the first provider, not a ban on
  others.
