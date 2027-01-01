# Wayfinder: the v2 plan

This folder is a **read-only local copy** of the v2 plan. The plan itself lives in GitHub Issues on
`Rajnish-J/ADLC`, and GitHub is the source of truth. Everything here except this README and
the `.mjs` files is generated.

```sh
node docs/wayfinder/sync.mjs   # refresh after any issue changes (needs `gh auth login`)
node docs/wayfinder/next.mjs   # what can be started now
node docs/wayfinder/next.mjs --assume-closed 3   # what opens once #3 is closed
node --test docs/wayfinder/plan.test.mjs         # test the scripts
```

## How the plan is organised

There are two levels: **specs** and their **sub-issues**.

```
map.md                  #1   the map: destination, rules, open questions, out of scope
execution-plan.md       #75  the sprint and the order to work things in
plan-147.md             #147 the second plan: five features for coding agents, their order and open questions
specs/
  01-foundation-.../
    spec.md                  the spec: the source of truth for scope and acceptance criteria
    tasks/02-....md          its sub-issues, each sized to one agent session
  ...
  18-move-the-features-of-harness-.../
```

Every file starts with front-matter giving the issue number, URL, state, parent, and the tickets it
is **blocked by** and **blocking**.

| # | Spec | Issue | Sub-issues |
|---|---|---|---|
| 01 | Foundation and developer platform | #64 | #2 to #5 |
| 02 | Data model and shared contracts | #65 | #6, #7, #8, #51 |
| 03 | Authentication and identity | #66 | #9 to #16 |
| 04 | AI assistants and model provider | #67 | #17, #18, #52 |
| 05 | API gateway | #68 | #19 to #25 |
| 06 | Orchestrator and workflow engine | #69 | #27 to #32 |
| 07 | Web application | #70 | #33 to #39 |
| 08 | GitHub repository integration | #71 | #26, #40, #41 |
| 09 | VS Code extension | #72 | #42 to #44 |
| 10 | Launch, security and Azure removal | #73 | #45 to #48 |
| 11 | Research and technical spikes | #74 | #49, #50 |
| 12 | Common (shared parts of specs 13 to 17) | #148 | #149 to #152 |
| 13 | Agentic testing and debugging | #153 | #154 to #161 |
| 14 | Context engineering for coding agents | #162 | #163 to #169 |
| 15 | Agent execution recorder and replay | #170 | #171 to #177 |
| 16 | Agent quality, benchmarking and governance | #178 | #179 to #187 |
| 17 | Environment and infrastructure manager | #188 | #189 to #195 |
| 18 | Move the features of Harness into ADLC | #212 | #213 to #238 |

Specs 01 to 11 are the v2 rebuild (#75). Specs 12 to 17 are the second effort (#147). Spec 18 brings the features of the
old application Harness into ADLC.

### Adding work

- Make each new task a sub-issue of the spec it belongs to, and add it to that spec's Tasks list.
- If it fits no spec, put it under the shared issue `[Spec] Common` (#148).
- If a task needs work from another spec, mark both the task and its spec as blocked by that issue.
- `sync.mjs` warns about open tasks that have no spec.

## Order of work

A spec is blocked by the sub-issues it needs from other specs, and opens when the last of them is
**closed**. `develop` is the default branch, so merging a PR into it closes the issues on its `Closes` lines.
A task in a blocked spec may open earlier than the spec itself.

`next.mjs` shows what is ready. #75 lists what each spec of the rebuild waits for, and #147 gives the order of the
second effort.

## Working a task

1. Read the `spec.md` first, then the task.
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
- The same goes for Harness, the application that spec 18 replaces. Its code is at the tag `legacy-harness`: run
  `git fetch --tags`, then `git show legacy-harness:<path>` (for example `git show legacy-harness:backend/app/agent/loop.py`).
  Paths in the tasks that start with `backend/` or `frontend/` are paths in Harness.
- Cloud direction: the product is moving from "Azure-free" to **cloud-agnostic** (Azure, AWS and GCP
  pluggable). Which layers become pluggable is still an open question on the map. Until it is settled,
  specs that say "Google/GitHub only" or "GitHub only" describe the first provider, not a ban on
  others.
