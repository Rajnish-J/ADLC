# Evidence of a run, and the shared parts of the five agent features

## Overview

Five features for coding agents are planned: debugging, context, recordings, quality and environments. They all need the
same four things, which spec #148 builds first: rules for what is recorded, a store for it, tool groups for agents, and a
place in the web app. After this spec, what happens during a run can be stored safely and in order. Nothing sends it yet.

- Spec: [#148 Common](https://github.com/Rajnish-J/ADLC/issues/148), part of the plan
  [#147](https://github.com/Rajnish-J/ADLC/issues/147)
- Branches: `feat/agent-insights-features`, pull request [#196](https://github.com/Rajnish-J/ADLC/pull/196), and
  `feat/evidence-store`, pull request [#197](https://github.com/Rajnish-J/ADLC/pull/197)
- Rules: [ADR 0011](../../adr/0011-evidence-of-a-run.md)

## What was built

### #149 Decide what evidence is captured, redacted and kept

Merged with #196. [ADR 0011](../../adr/0011-evidence-of-a-run.md) holds the rules that the repo owner decided.

### #151 Tool groups for coding agents in the extension

Commit `6be63f2`, merged with #196. A step gets only the tools of the groups it needs, so new tools do not crowd the
context of every agent.

### #152 Navigation and page frame for the new project pages

Commit `fe90ecb`, merged with #196. Every project has the tab **Insights**, with a second row for the five pages.

### #150 Evidence store and ingest endpoint

Commits `0807a1b` and `92f384c`.

- **Contract:** six new types of events, a batch, and three project settings. A field that is not in the contract is
  refused, so a header or a body has no way in.
- **Endpoint** for the window that claimed the run, with a limit of 60 batches a minute and 2 MB each.
- **One set of rules for secrets,** used on the computer before sending and by the API before storing.
- **Long content** in its own table, cut at 100,000 characters, and deleted after 30 days or what the project chose.
- **Deletion by a person,** for the project owner and org admins, with an entry in the audit log.
- **The card "Recording of runs"** in the project settings, and texts for the new events on the page of a run.

## Files changed

For #150. The files of the others are in #196.

| Area | Files (below `v2/` unless noted) |
|---|---|
| Contracts | `packages/contracts/src/evidence.ts` (new), `runEvents.ts`, `projects.ts`, `rbac.ts` |
| Redaction | `packages/core/src/redact.ts` (new, replaces `apps/api/src/repos/redact.ts`), `apps/api/src/repos/ignoreRules.ts` |
| Database | `apps/api/src/db/schema.ts`, `migrations/0017_run_evidence.sql`, `services/orchestrator/app/db/tables.py` |
| API | `apps/api/src/runs/evidence.ts` (new), `routes.ts`, `service.ts`, `present.ts`, `orchestrator/client.ts`, `rateLimit.ts` |
| Orchestrator | `services/orchestrator/app/runs/evidence.py` (new), `store.py`, `sweeper.py`, `routes.py`, `app/harness/routes.py` |
| Extension | `apps/extension/src/runs/evidence.ts` (new), `platform/client.ts` |
| Web app | `settings/EvidenceSettings.tsx` (new), `settings/page.tsx`, `activity/activity.ts`, `workflow/runs/[runId]/run.ts` |
| Tests | a test next to each, `tests/redaction-cases.json` (shared), `services/orchestrator/tests/test_evidence_db.py` |
| Docs | ADR 0010 and 0011, `THREAT_MODEL.md`, `DEPLOYMENT.md`, `api/contracts.md` |

## Architecture and decisions

```mermaid
flowchart LR
  subgraph VS[VS Code]
    E[What the agent did] --> R1[Remove secrets]
  end
  R1 -- "POST …/evidence" --> API
  subgraph API
    P[Permission, limit,<br/>project settings] --> R2[Remove secrets again,<br/>cut long content]
  end
  R2 --> O[Orchestrator<br/>numbers the events]
  O --> EV[(run_events<br/>facts, stay)]
  O --> AR[(run_artifacts<br/>content, end date)]
  S[Sweeper] -- "deletes at the end date" --> AR
```

- **The orchestrator writes, the API checks,** as for everything about a run ([ADR 0008](../../adr/0008-orchestrator.md)).
- **The order of a batch counts, not the clock** of the computer. Events are numbered while the run is locked.
- **The same id counts once,** so a window can send a batch again after a lost answer.
- **A project with capture off refuses the whole batch** and names the items. Nothing disappears silently.
- **After a deletion the run takes no more evidence.** Otherwise a repeated batch would bring it back.
- **A run takes evidence for one hour after its end,** for what a window could not send in time.
- **Log and console text is content, never part of the event,** because every member can read events.
- **One live event a second for each run,** however much evidence arrives.

## How to run and use it

Run `npm run db:migrate` in `v2/` once, for migration `0017`. Then open **Settings** of a project and look for
**Recording of runs**. To send evidence by hand, claim a run in VS Code and call the endpoint with your access token. The
[API reference](../../api/contracts.md) has the shape of a batch.

## Traceability

| # | Source | Criterion | Test / proof | Status |
|---|---|---|---|---|
| 1 | #148 | An ADR says what is captured, redacted, seen and deleted | ADR 0011, accepted | Done |
| 2 | #148 | Evidence can be read back in order, and sending it twice changes nothing | `runs.db.test.ts`, "gives the evidence of a run back in order"; `test_evidence_db.py`, "a batch is stored in order" | Done |
| 3 | #148 | A step gets only the tool groups it needs | #151 | Done |
| 4 | #148 | Each of the five pages has a place in every project and works on a phone | #152 | Done |
| 5 | #150 | A batch is stored in order, and sent twice adds nothing | `test_evidence_db.py`, "a batch …" and "two batches at once …" | Done |
| 6 | #150 | Only the window that claimed the run, and not after access was lost | `test_evidence_db.py`, "only the window …"; `runs.db.test.ts`, "takes no evidence from others …" | Done |
| 7 | #150 | Secrets are redacted on both sides, with one list of cases | `redaction-cases.json`, used by the tests of core, the API and the extension | Done |
| 8 | #150 | Content above the limit is cut and marked | `apps/api/src/runs/evidence.test.ts` | Done |
| 9 | #150 | Expired content is deleted and its event still reads well | `test_evidence_db.py`, "content past its end date …"; `run.test.ts` | Done |
| 10 | #150 | Old and new projects have the default setting | `runs.db.test.ts`, "a project that never set anything" | Done |
| 11 | #150 | A project with capture off refuses what is not always captured | the same test: `409 capture_off` | Done |
| 12 | #150 | An owner deletes the evidence, the run stays, the audit log says by whom, a lead cannot | `runs.db.test.ts`, "lets an owner delete …"; `test_evidence_db.py`, "deleted evidence leaves the run …" | Done |
| 13 | #150 | The parity test and the API reference are up to date | `test_schema_parity.py`, `npm run docs:api:check` | Done |

## Test report

GitHub Actions on 2026-12-29, for `92f384c`, with its own Postgres:

| Job | Result |
|---|---|
| JavaScript: lint, types, build, unit tests | pass: 1,895 tests, 1 skipped |
| JavaScript: database tests | pass: 521 tests |
| Python: ruff, mypy, pytest | pass: 467 tests, none skipped |
| Browser | pass: 12 tests |
| Docs, dependency audit, secret scan, vendor names | pass |
| GitGuardian (not required) | green, after the made-up password of two test cases was split up |

The settings card and the page of a run were also opened in a browser with sample data, at 1280 and 360 pixels.

**Not done:** a test by hand against the hosted development database, with a real run from VS Code.

## Known limitations and follow-ups

- **The extension sends nothing yet.** [#156](https://github.com/Rajnish-J/ADLC/issues/156) and
  [#172](https://github.com/Rajnish-J/ADLC/issues/172) add that.
- **Stored output cannot be opened yet.** [#173](https://github.com/Rajnish-J/ADLC/issues/173) adds it.
- **There is no button for deleting evidence,** only the endpoint.
- **A secret without a known shape** that is in no `.env` file can be missed.
