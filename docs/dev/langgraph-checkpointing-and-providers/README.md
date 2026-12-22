# LangGraph checkpointing and OpenAI-compatible providers (research)

## Overview

This research answers the questions that block the orchestrator's durable runs and the provider-agnostic AI client:

- How should LangGraph store checkpoints in Postgres?
- How does a run resume after a crash?
- What differs between OpenAI-compatible providers for chat, tools, streaming and embeddings?

The answer is one report, which changes no code:
[docs/research/50-langgraph-checkpointing-and-providers.md](../../research/50-langgraph-checkpointing-and-providers.md).

Links:
- Sub-issue: [#50 LangGraph Postgres checkpointing and OpenAI-compatible providers](https://github.com/Rajnish-J/ADLC/issues/50)
- Parent spec: [#74 Research and technical spikes](https://github.com/Rajnish-J/ADLC/issues/74). This work covers **only #50**. [#49 GitHub auth and token strategy](https://github.com/Rajnish-J/ADLC/issues/49) is still to do.
- Unblocks: [#29](https://github.com/Rajnish-J/ADLC/issues/29) (run lifecycle with durable checkpoints), [#52](https://github.com/Rajnish-J/ADLC/issues/52) (OpenAI-compatible model client) and, with #8 and #15, spec [#67](https://github.com/Rajnish-J/ADLC/issues/67).
- Branch: `research/langgraph-checkpointing-and-providers`

## What was built

### #50 LangGraph Postgres checkpointing and OpenAI-compatible providers (`2cacf23`)

The report has seven sections:

| Section | Content |
|---|---|
| 1. Summary | The recommendations for #29 and #52, as bullets |
| 2. Checkpoint setup | Package versions, pool options, `search_path=orchestrator`, `setup()` under an advisory lock, grants, serializer hardening, cleanup APIs |
| 3. Resume and sweeper | Durability modes, interrupt and resume rules, startup recovery that tells paused runs from mid-step deaths, and a sweeper design |
| 4. Provider matrix | 11 providers × 9 capabilities, followed by a table of incompatibilities and their workarounds |
| 5. Config for #52 | How each `AI_*` variable maps per provider, how the 1536-size embedding column is handled, and what the fake server for tests must do |
| 6. Unblocking | Each acceptance criterion of #29 and #52, with the section that answers it |
| 7. Sources | Official docs and source code, all accessed 2026-12-22 |

## Files changed

```
docs/research/50-langgraph-checkpointing-and-providers.md        (new, the report)
docs/dev/langgraph-checkpointing-and-providers/README.md         (new, this page)
docs/DEVELOPMENT.md                                              (one row)
docs/wayfinder/specs/11-research-and-technical-spikes/spec.md    (mirror: #50 ticked)
docs/wayfinder/specs/11-research-and-technical-spikes/tasks/50-… (mirror: criteria ticked)
```

No file under `v2/` changes.

## Architecture and decisions

The findings that shape #29:

- **LangGraph owns the tables in `orchestrator`, and Drizzle owns the schema.** Drizzle migration `0002` creates the empty schema. `AsyncPostgresSaver.setup()` creates and migrates `checkpoints`, `checkpoint_blobs`, `checkpoint_writes` and `checkpoint_migrations`. The saver has no schema option, so its own pool sets `search_path=orchestrator`. No Drizzle migration is needed for the checkpoint tables.
- **`setup()` takes no lock**, so a replica holds `pg_advisory_lock` while it runs.
- **`durability="sync"`**, because a crash under the default `"async"` mode can lose the latest checkpoint.
- **`thread_id` is `runs.id`.** A terminal status is written first and `adelete_thread` runs second. The sweeper deletes leftovers.
- **Mid-step deaths are marked failed exactly once** with `UPDATE … WHERE status = 'running' RETURNING`.
- **The only possible migration** is a lease (`owner_id`, `heartbeat_at`) on `runs`. It is needed only if #29 runs more than one orchestrator replica.

The findings that shape #52:

- Use Chat Completions only, and send only the request subset every provider accepts. Leave out forced `tool_choice`, `strict`, `response_format`, `n`, `logprobs`, `seed`, `name` on messages, and a default temperature.
- The client checks every embedding's length against `EMBEDDING_DIMENSIONS` (1536, from #8). On a mismatch it falls back to keyword search.

Decisions the author made while this was built:

- The report goes in as a merged doc on a `research/` branch off `develop`. The wayfinder default is a throwaway research branch that is never merged.
- Scope is #50 only. #49 is handled separately.
- The provider matrix covers OpenAI, Anthropic's compatibility endpoint, Ollama, vLLM, LM Studio, OpenRouter, Groq, Together, Mistral, DeepSeek and Gemini's compatibility endpoint.
- The Windows-only test failure found during ship-check is fixed separately in [PR #83](https://github.com/Rajnish-J/ADLC/pull/83), so this branch stays docs-only (spec #74: "No code changes are made by the research itself").

Left open for the #52 / #67 author: optional `AI_EMBEDDING_BASE_URL` and `AI_EMBEDDING_API_KEY`, so that chat and embeddings can come from different providers (report §5).

## How to run and use it

There is nothing to run. Read the report before starting #29 or #52:

- #29: §2 (exact config) and §3 (resume and sweeper), then §6 for the criterion-by-criterion map.
- #52: §4 (matrix and workarounds) and §5 (config, embeddings, fake server), then §6.

Library versions and provider behaviour change. Check the versions in §2.1, and the items under "Not verified" in §7, when the work starts.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #50 | A short report with a recommended checkpoint setup and provider matrix | Report §1–§4 | §2 gives the setup, §4 has the 11-provider matrix | Done |
| 2 | #50 | It names the exact config and any migration needed | Report §2.1–§2.3, §3.4, §5 | Packages, pool kwargs, `setup()` code, grant SQL, `AI_*` table; migration answer: none for checkpoints, lease columns only for more than one replica | Done |
| 3 | #50 | It unblocks #29 and #52 | Report §6 | Every acceptance criterion of #29 (6) and #52 (6) maps to a section | Done |
| 4 | #50 | Sources are cited | Report §7 | 40+ URLs to official docs and source, with the access date | Done |
| 5 | #74 | Both reports cite sources | Report §7 (this half) | #49's report is not on this branch | Open (#49) |
| 6 | #74 | Auth and orchestration tickets can proceed without further research | Report §6 covers orchestration and AI | Auth depends on #49 | Open (#49) |
| 7 | #74 | No code changes are made by the research itself | `git diff --stat origin/develop...HEAD` lists only files under `docs/` | No file under `v2/` | Done for #50; open until #49 |
| 8 | #74 Spec | LangGraph and providers section (saver setup, migrations, schema ownership, cleanup, resume, sweeper, provider comparison, Anthropic and local incompatibilities) | Report §2, §3, §4, §4.1 | Each named topic has its own subsection | Done |

Other checks:
- Nothing out of scope was added.
- No existing behaviour changed.
- No TODO, debug output or secrets were added.

## Test report

This branch changes only Markdown outside `v2/`. CI runs only on `v2/**`, so it does not run for this PR. The local checks ran on the branch, which is `develop` plus the report, on Windows with Node 24.18:

| Command | Result | Time |
|---|---|---|
| `npm ci` | pass | 92 s |
| `npm run lint` | pass | 11 s |
| `npm run typecheck` | pass | 26 s |
| `npm test` | **169/170 pass, 1 fail**: `tests/with-env.test.ts` › "passes the file to the command, and real variables win" | 8 s |
| `npm run build` | pass | 17 s |
| `npm run test:db`, `db:migrate`, `db:seed` | not run: the only local Postgres is shared with another checkout that has unmerged migrations | – |
| `uv run ruff`, `mypy`, `pytest` (orchestrator) | not run: `uv` is not installed on this machine; no Python changed | – |

About the failure:
- It was already on `develop`, it happens only on Windows, and this branch did not cause it. `v2/scripts/with-env.mjs` spawned with `shell: true` on Windows, which splits arguments that contain spaces.
- It is fixed in [PR #83](https://github.com/Rajnish-J/ADLC/pull/83). With that fix, `npm test` gives 173/173.

No tests were added or changed, because the change is docs only.

## Known limitations and follow-ups

- The report is longer than the ticket's "short". Section 1 is the one-page summary.
- Some provider facts were not documented anywhere. Check them at build time (report §7, "Not verified"):
  - streaming usage on Groq, Together and Mistral;
  - forced `tool_choice` on Groq and Together;
  - `dimensions` on Gemini's compatibility endpoint;
  - `/models` on Anthropic's compatibility endpoint;
  - vLLM streamed tool deltas.
- Open decision for #52 / #67: separate embedding provider settings.
- Decision for #29: one replica (startup recovery is enough) or several (add the lease migration).
- Spec #74 stays open until #49 is done.
