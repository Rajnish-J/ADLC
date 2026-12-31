# Documentation and ADRs

## Overview

v2 had a README written for the scaffold stage and one ADR. A new contributor could start the database, but could not
learn how to install, use or deploy the platform, why its main boundaries look the way they do, or what the shared
contracts contain. This work adds that documentation and keeps the parts that can drift honest with CI.

- Spec: [#73 Launch, security and Azure removal](https://github.com/Rajnish-J/ADLC/issues/73). This branch covers
  only its docs task.
- Sub-issue: [#47 Documentation and ADRs](https://github.com/Rajnish-J/ADLC/issues/47). It started early: #47 waits
  only on #2, which is done, while the rest of #73 is still blocked.
- Branch: [`feat/documentation-and-adrs`](https://github.com/Rajnish-J/ADLC/tree/3e49f1b64725c301cebb302c23132fa8ee13716b), cut
  from `develop` in its own worktree (`ADLC-worktrees/feat-documentation-and-adrs`) so it could run beside #8, #9 and
  #27.

#47 is **not complete** on this branch alone. Its identity and session ADR (0006) is written by #9 in
[PR #86](https://github.com/Rajnish-J/ADLC/pull/86). #47 closes once both pull requests merge.

**Update, 2026-12-27:** #47 was finished in [Documentation and ADRs for launch](../documentation-adrs-launch/README.md).

## What was built

### #47 Documentation and ADRs (`b56581f`)

**Guides.** The [README](../../../README.md) was rewritten as the front door: what ADLC is, what works today, a quick
start, a map of the docs and the repository layout. Three new guides hold the detail:

- [INSTALL](../../INSTALL.md): prerequisites, first setup, the environment variable groups, and a troubleshooting table.
- [USAGE](../../USAGE.md): the services and their addresses, the demo data, schema and contract changes, and every
  check.
- [DEPLOYMENT](../../DEPLOYMENT.md): build and start per component, production configuration, database and
  migrations, CI jobs and branch protection, which moved here from the README.

Each guide describes only what runs today. Each unbuilt area gets a short **Planned** note that links its spec (#66 to
#73), so the guides need a revision at launch rather than a rewrite.

**ADRs.** Three proposed ADRs, each naming the ticket that accepts it:

- [0007 One OpenAI-compatible AI provider](../../adr/0007-ai-provider.md): accepted by #52, with #50's findings.
- [0008 Python orchestrator on LangGraph with Postgres checkpoints](../../adr/0008-orchestrator.md): accepted by #27
  and #29, with #50's findings.
- [0009 One GitHub App for sign-in and repository access](../../adr/0009-github-integration.md): from the #49
  research, accepted by #11 and #40.

The [ADR index](../../adr/README.md) lists every v2 ADR with its status, including 0006 from #9.

**Removal note.** [docs/removed-in-v2.md](../../removed-in-v2.md) explains why the v1 code tied to Microsoft's cloud
was removed rather than ported. It covers sign-in, AI, gates, classification, telemetry, extension identity, boards,
repositories, CI/CD and the catalog schema, with the v2 replacement for each. It also lists the `.claude/` helpers
that #48 still has to delete, and gives a search for leftovers.

**Generated API reference.** [`v2/scripts/api-reference.mjs`](../../../v2/scripts/api-reference.mjs) imports each
built module of `@adlc/contracts` and writes [docs/api/contracts.md](../../api/contracts.md). For every export it
writes:

- for an object schema: a field table (field, type, required, description) and the JSON Schema from
  `z.toJSONSchema()`, folded into `<details>`;
- for other schemas: a one-line type;
- for value lists, patterns and helper functions: their values or a short note.

Descriptions come from the `/** doc comments */` in the TypeScript source. `--check` fails when the committed file is
stale.

**CI.** A new `Docs` job in [`ci.yml`](../../../.github/workflows/ci.yml) runs markdownlint-cli2 (config in
[`.markdownlint-cli2.jsonc`](../../../.markdownlint-cli2.jsonc)), the reference check, and lychee in offline mode for
links between files. The workflow's `paths` filters now include `docs/**`, `README.md` and the lint config, so CI also
runs on docs-only pull requests.

### #47 Refresh after the #8 merge (`8f03a93`)

`develop` gained the memory and repository schema (#85) while this branch was open. After the rebase:

- The reference was regenerated with the new `memory` and `repositories` modules.
- One of their doc comments contains a bare URL, which markdownlint rejects (MD034). The generator now turns bare
  URLs into `<autolinks>` without the sentence's trailing punctuation.
- DEPLOYMENT now says migration `0005` creates the pgvector extension.
- ADR 0009 now says migration `0007` already shipped the installation-aware `git_connections` and `github_user_tokens`.

## Files changed

From `git diff --stat origin/develop...HEAD`:

| Area | Files |
| --- | --- |
| Guides | `README.md`, `docs/INSTALL.md` (new), `docs/USAGE.md` (new), `docs/DEPLOYMENT.md` (new) |
| ADRs | `docs/adr/README.md`, `docs/adr/0007-ai-provider.md`, `0008-orchestrator.md`, `0009-github-integration.md` (new) |
| Removal note | `docs/removed-in-v2.md` (new) |
| API reference | `docs/api/contracts.md` (generated), `v2/scripts/api-reference.mjs` and `api-reference.d.mts` (new) |
| Tooling and CI | `.github/workflows/ci.yml`, `.markdownlint-cli2.jsonc` (new), `v2/package.json` (3 scripts, `markdownlint-cli2`), `v2/package-lock.json` |
| Tests | `v2/tests/api-reference.test.ts` (new) |
| Ship-check | `docs/dev/documentation-and-adrs/README.md`, `docs/DEVELOPMENT.md`, `docs/wayfinder/` (mirror sync) |

## Architecture and decisions

```mermaid
flowchart LR
  src["packages/contracts/src/*.ts<br/>zod schemas + doc comments"] -->|tsc -b| dist["packages/contracts/dist/*.js"]
  dist -->|import| gen["scripts/api-reference.mjs"]
  src -->|read doc comments| gen
  gen -->|npm run docs:api| md["docs/api/contracts.md"]
  gen -->|--check| ci["CI: Docs job"]
  md --> test["tests/api-reference.test.ts<br/>committed file = generated"]
```

| Decision | Choice | Why |
| --- | --- | --- |
| ADR status (author) | All proposed now; each names the ticket that accepts it | The research and design tickets (#9, #50, #27) were still open. Proposed ADRs give contributors the intended design without claiming it is built |
| Identity ADR (author) | Deferred to #9's 0006 (PR #86); #47 stays open until both merge | #9 was already writing it. Two identity ADRs would contradict each other |
| Cloud stance (author) | Cloud-agnostic, following the map decision of 2026-12-21, not the spec's "Azure-free" wording | The map supersedes the spec's older goal. Docs name no vendor except the removal note |
| Scope (author) | Today's behaviour plus **Planned** notes per spec | Docs that describe unbuilt features mislead. Planned notes keep the gaps visible |
| API reference (author) | zod `z.toJSONSchema()` rendered to Markdown, checked in CI and in a test | Contracts are the only source of shared shapes. A generated, checked file cannot drift. OpenAPI waits for real routes (#68) |
| Removal note filename | `docs/removed-in-v2.md` instead of `azure-removal.md` | #48's grep gate allows only the note. A vendor name in the filename would make every link to it fail the gate |
| ADR numbers | 0007 to 0009 | 0006 is taken by #9 |
| Doc comments as descriptions | Read from the TypeScript source with a regex, per export and per property | zod schemas carry no JSDoc at runtime. Adding `.describe()` everywhere would change the contracts |
| Lint scope | `README.md`, `docs/*.md`, `docs/adr/`, `docs/api/` | The plan mirror, the v1 archive, the dev logs and research notes are generated or historical, and must not break the job |
| Link check | lychee `--offline` | Checks links between files without network flakiness. External links are not checked |

Alternatives rejected: an OpenAPI file (no routes exist yet, so it would be all components), vendor-specific docs per
cloud, and a hand-written contracts reference (it would drift).

## How to run and use it

From `v2/`:

```bash
npm run docs:api         # regenerate docs/api/contracts.md after changing a contract
npm run docs:api:check   # exit 1 if the committed reference is stale
npm run docs:lint        # markdownlint over the v2 docs
```

The reader's entry point is the [README](../../../README.md). From there, [INSTALL](../../INSTALL.md) →
[USAGE](../../USAGE.md) → [DEPLOYMENT](../../DEPLOYMENT.md). To add an ADR, take the next free number and add a row to
the [index](../../adr/README.md).

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #47 | README, INSTALL, USAGE and DEPLOYMENT rewritten for v2 | `README.md`, `docs/INSTALL.md`, `docs/USAGE.md`, `docs/DEPLOYMENT.md` | `docs:lint` 0 issues; relative link check; each claim checked against the code (ports, scripts, seed, env rules, migrations) | Done |
| 2 | #47 | ADRs: identity/session, AI provider, orchestrator, GitHub integration | `docs/adr/0007`, `0008`, `0009`; index row for 0006 | `docs:lint`; link check. Identity ADR 0006 is in #9's PR #86, not on this branch | Partial |
| 3 | #47 | Azure removal note listing what was removed and why | `docs/removed-in-v2.md` | Removed items checked against the `legacy-v1` tag (packages, files, env vars); the vendor-name search over the other v2 docs finds nothing | Done |
| 4 | #47 | API reference generated from contracts | `v2/scripts/api-reference.mjs`, `docs/api/contracts.md` | `api-reference.test.ts` (23 tests, including committed = generated); `docs:api:check`; a deliberate contract edit made the check exit 1 | Done |
| 5 | #47 | Docs build/lint passes in CI | `Docs` job in `ci.yml`; `docs:lint`, `docs:api:check` scripts | Both pass locally; PR #87 CI: `Docs` passed (markdownlint 0 issues, reference up to date, lychee 84 local links, 0 errors) | Done |
| 6 | #47 note | All docs Azure-free except the removal note | Vendor-neutral wording in every other doc | `grep -i -E "azure\|entra\|foundry\|msal"` over README, guides, ADRs and the reference: no match | Done |
| 7 | #73 | Docs cover run, install, usage and deployment | As row 1 | As row 1 | Done |
| 8 | #73 spec, Docs | Rewrite README, INSTALL, USAGE, DEPLOYMENT; ADRs for identity, AI, orchestrator, GitHub; removal note | Rows 1 to 3 | Rows 1 to 3 | Partial (identity ADR in #86) |

The other #73 criteria (smoke path, security findings, grep gate) belong to #45, #46 and #48 and remain open.

## Test report

Run on Windows, Node 24.18, after rebasing on `develop` (`86f588d`):

| Command (from `v2/`) | Result | Time |
| --- | --- | --- |
| `npm run lint` | Pass (ESLint and Prettier) | 4 s |
| `npm run typecheck` | Pass | 12 s |
| `npm test` | Pass: 18 files, 247 tests | 5 s |
| `npm run build` | Pass | 8 s |
| `npm run docs:lint` | Pass: 12 files, 0 issues | 2 s |
| `npm run docs:api:check` | Pass: up to date | 2 s |
| Relative link check (script equivalent to lychee `--offline`) | Pass: every relative link resolves | <1 s |
| `npm run test:db`, migrate and seed | Not run locally (Docker Desktop stopped). PR #87 CI `JavaScript` job: pass | 55 s in CI |
| `uv run ruff check . && ruff format --check && mypy && pytest` | Not run locally (uv not installed). PR #87 CI `Python` job: pass | 16 s in CI |

New tests, all in [`v2/tests/api-reference.test.ts`](../../../v2/tests/api-reference.test.ts):

- `readDocs` finds export and property doc comments in source order: descriptions land on the right schema and field.
- `readDocs` turns bare URLs into autolinks without trailing punctuation: generated Markdown passes MD034.
- `describeType` (13 cases): strings with formats, enums, constants, nullable unions, arrays, tuples, records, plain
  and tagged objects, `$ref` and empty schemas each render as a readable type.
- `renderReference`, 7 cases:
  - module list and source links;
  - field tables with required flags and doc comments;
  - unrepresentable schemas (`z.date()`) render as `any` without failing;
  - JSON Schema blocks;
  - enums, unions, constants, patterns and functions;
  - source order and a single trailing newline;
  - stable output.
- `docs/api/contracts.md` matches the contracts: the committed reference equals a fresh render.

Rerun with `npx vitest run tests/api-reference.test.ts` from `v2/`.

## Known limitations and follow-ups

- **#47 stays open** until #9's PR #86 merges. Then link 0006 in the [ADR index](../../adr/README.md) and in the
  removal note, and close #47.
- **ADR 0009** points to the #49 research note by path. Make it a link when that research merges to `develop`.
- **#48's grep gate** must allow the v2 tests that prove v1 values are rejected (`AUTH_MODE=entra`, provider `azure`,
  driver `foundry`).
- **Branch protection:** add `Docs` to the required checks.
- **External links** are not checked (offline mode). A scheduled online run could be added later.
- The API reference lists schemas only. Add routes once the gateway (#68) defines them.
- The API and orchestrator bind to fixed `127.0.0.1` ports. DEPLOYMENT documents this until #19 and #27 make it
  configurable.
