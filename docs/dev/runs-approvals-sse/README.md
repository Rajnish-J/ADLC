# Runs, approvals and live run events

- **Spec:** [#68 API gateway](https://github.com/Rajnish-J/ADLC/issues/68)
- **Sub-issue:** [#24 Runs, approvals and SSE](https://github.com/Rajnish-J/ADLC/issues/24)
- **Branch:** [`feat/runs-approvals-sse`](https://github.com/Rajnish-J/ADLC/tree/0ddaa5dfc26148e353551bb51999dfefba545ebd)

## Overview

A run is one execution of a workflow. The web app ([#38](https://github.com/Rajnish-J/ADLC/issues/38)) and the VS Code
extension ([#44](https://github.com/Rajnish-J/ADLC/issues/44)) need to start, follow and approve runs through the
gateway. This change adds those routes, the live events for runs and steps, and the route the orchestrator uses to
report changes. There is no new user interface and no database migration: the tables came with
[#7](https://github.com/Rajnish-J/ADLC/issues/7).

**Start, claim, cancel and approve do not work end to end yet.** The orchestrator serves only `/health`. It gets the
run routes with [#29](https://github.com/Rajnish-J/ADLC/issues/29) and
[#30](https://github.com/Rajnish-J/ADLC/issues/30). Until then those four requests answer 502. Listing, detail and
live events work now.

## What was built

### #24: Runs, approvals and SSE ([`d7c5ebc`](https://github.com/Rajnish-J/ADLC/commit/d7c5ebc))

- Run list and run detail, read from the database.
- Start, claim, cancel, and approve or reject, carried out by the orchestrator.
- A client for the orchestrator with one error mapping.
- `POST /internal/runs/:id/changed` for the orchestrator.
- Two live events, `run.changed` and `step.changed`.
- Audit entries `run.started`, `run.claimed`, `run.cancelled`, `run.approved` and `run.rejected`.

## Files changed

| Area | Files |
| --- | --- |
| Contracts | `v2/packages/contracts/src/`: `runs.ts`, `events.ts` |
| Runs | `v2/apps/api/src/runs/`: `routes.ts`, `service.ts`, `present.ts`, `announce.ts` |
| Orchestrator | `v2/apps/api/src/orchestrator/`: `client.ts`, `internalRoutes.ts` |
| Existing API files | `app.ts` (registers the routes), `server.ts` (passes the orchestrator URL and token) |
| Tests | `runs/runs.db.test.ts`, `packages/contracts/src/runs.test.ts`, `events.test.ts` |
| Docs | `docs/api/contracts.md` (generated), this page, `docs/DEVELOPMENT.md`, `docs/wayfinder/` |

## Architecture and decisions

```mermaid
sequenceDiagram
  participant C as Client
  participant G as Gateway
  participant O as Orchestrator
  participant D as Postgres
  C->>G: POST /api/v1/projects/KEY/runs
  G->>D: project, story, workflow, role
  G->>O: POST /runs (token, user id)
  O->>D: writes the run
  O-->>G: runId
  G->>D: audit entry
  G-->>C: 201, the run
  G-->>C: SSE run.changed
  O->>G: POST /internal/runs/ID/changed
  G-->>C: SSE run.changed or step.changed
```

Decisions made by the author:

- **The gateway is a facade.** It checks permission, asks the orchestrator and records the result. It never changes a
  run itself. Writing run states in the gateway was rejected, because #29 would have to replace that logic.
- **The orchestrator calls back** to report changes. Postgres `LISTEN/NOTIFY` was rejected for now: it needs a
  dedicated connection and reconnect handling. So was publishing only after gateway actions, which would not stream
  step progress.
- **A run list** was added to the endpoints the issue names.

Other choices:

- **State rules stay in the orchestrator**: wrong status, blocked or done story, missing harness. The gateway does
  not repeat them.
- **Audit entries are written after the orchestrator accepts.** Other changes share a transaction with their entry,
  but this change happens in another process. If the entry cannot be written, the request fails although the run
  changed.
- **The audit log never holds the prompt, a comment or a cancel reason.** It can never be edited, and people type
  anything into those fields.
- **A 401 from the orchestrator becomes 502.** It means the gateway's token is wrong. Passed on, it would tell the
  client to sign the person out.
- The orchestrator's place in the system is described in [ADR 0008](../../adr/0008-orchestrator.md), and permissions
  in [ADR 0010](../../adr/0010-role-based-access-control.md).

## How to run and use it

No new variables. The gateway uses `ORCHESTRATOR_URL` and `ORCHESTRATOR_TOKEN`, which the orchestrator already reads.

```bash
cd v2
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev:api
npm run dev:orchestrator
```

### Routes for signed-in people

All paths start with `/api/v1/projects/:key`.

| Route | Who may | Body or query |
| --- | --- | --- |
| `GET /runs` | everyone who can view the project | `status`, `storyNumber`, `limit` (50, at most 100), `before` |
| `GET /runs/:id` | the same | |
| `POST /runs` | `run.start` | `workflowId`, `harness`, and optional `storyNumber`, `taskNumber`, `prompt`, `model`, `clientId` |
| `POST /runs/:id/claim` | the person who started the run | `clientId` |
| `POST /runs/:id/cancel` | `run.cancel` | optional `reason` |
| `POST /runs/:id/approval` | `run.approve` | `stepId`, `approved`, optional `comment` |

- A developer has `run.start` for a story assigned to them, and for a run without a story, which counts as their own.
  A developer has `run.cancel` for runs they started. Approving needs a lead, an owner or an org admin.
- A start needs a story or a prompt. A task needs its story.
- Every action answers with the run as it is afterwards. Start answers 201.
- Run detail holds `run`, `steps`, `events`, `eventsTruncated`, `evaluations` and `changes`. It holds the latest 1000
  events at most.

```bash
curl -X POST "$API_URL/api/v1/projects/DEMO/runs" \
  -H "authorization: Bearer $TOKEN" -H "content-type: application/json" \
  -d '{"workflowId":"<uuid>","harness":"claude-code","storyNumber":1}'
```

### Live events

`GET /api/v1/events` now also sends these, to people who can view the project:

- `run.changed`: `projectKey`, `runId`, `action`, `actorId`
- `step.changed`: the same and `stepId`

An approval sends both. A change can be announced twice, by the gateway and by the orchestrator's report. Clients
fetch what changed, so this is harmless.

### Contract for the orchestrator (#29 and #30)

The gateway sends `POST` requests with `x-adlc-internal-token` and `x-adlc-user-id`.

| Path | Body | Answer |
| --- | --- | --- |
| `/runs` | `projectId`, `storyId`, `taskId`, `workflowId`, `harness`, `prompt`, `model`, `clientId` | `{ "runId": "<uuid>" }` |
| `/runs/{id}/claim` | `clientId` | any 2xx |
| `/runs/{id}/cancel` | `reason` | any 2xx |
| `/runs/{id}/approval` | `stepId`, `approved`, `comment` | any 2xx |

Values the caller left out are sent as `null`. The orchestrator must have written the change before it answers, because
the gateway reads the run right after.

| The orchestrator | The caller gets |
| --- | --- |
| refuses with `{error, message, details}` | the same status and body |
| answers 401 | 502 `bad_gateway` |
| answers an error in another shape, or `/runs` without a `runId` | 502 `bad_gateway` |
| does not answer within 30 seconds, or cannot be reached | 503 `orchestrator_unavailable` |

After it changes a run, the orchestrator calls `POST /internal/runs/:id/changed` on the gateway with
`x-adlc-internal-token` and `{ "action": "completed", "stepId": "<optional>" }`. The answer is 204. The route is not
under `/api/v1`, so the web app does not forward it.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #24 | Start, claim, cancel, approve or reject | `runs/routes.ts`, `runs/service.ts` | lifecycle and rejection tests, against a fake orchestrator | Done (gateway side) |
| 2 | #24 | Run detail includes steps, events, evaluations and changes | `getRun` | "shows a run with its steps, events, evaluations and changes" | Done |
| 3 | #24 | SSE emits run and step events to authorized subscribers | `runs/announce.ts`, `events/routes.ts` | "streams run and step events to those who may see the project" | Done |
| 4 | #24 | Orchestrator errors map to the shared contract | `orchestrator/client.ts` | the refusal, 502 and 503 tests | Done |
| 5 | #24 | Tests cover lifecycle transitions and unauthorized access | `runs/runs.db.test.ts` | lifecycle and "lets only those who may do it" tests | Done |
| 6 | #24 | Mutations write audit entries with `recordAudit()` | `accepted` in `runs/service.ts` | lifecycle test, `auditCoverage.test.ts` | Done |
| 7 | #68 | SSE delivers to authorized subscribers only | `events/routes.ts` | `events.db.test.ts` and the run stream test | Done (ticked earlier) |
| 8 | #68 | Every endpoint validates with `packages/contracts` | routes built so far | the catalog, memory and profile routes do not exist yet | Open |
| 9 | #68 | Permissions are enforced in services | routes built so far | the same | Open |
| 10 | #68 | Errors use one envelope | routes built so far | the same | Open |

## Test report

Run on 2026-12-24 against Postgres 16 with pgvector. All passed.

| Command (in `v2/`) | Result |
| --- | --- |
| `npm run lint` | pass, 10 s |
| `npm run typecheck` | pass, 14 s |
| `npm test` | 619 tests in 37 files, 8 s |
| `npm run build` | pass, 14 s |
| `npm run db:migrate` and `db:seed`, twice each | pass |
| `npm run test:db` | 297 tests in 23 files, 31 s |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:api:check`, `npm run docs:lint` | pass |
| `uv sync --locked`, `ruff check`, `ruff format --check`, `mypy` (orchestrator) | pass |
| `uv run pytest` (orchestrator) | 36 tests, 5 s |

`develop` had 616 unit tests and 285 database tests before this change.

New tests in `runs/runs.db.test.ts`:

| Test | What it proves |
| --- | --- |
| takes a run through start, claim, approval and cancel | the calls sent, the audit entries and the events |
| records a rejection and keeps the prompt out of the audit log | rejection works and the prompt is not logged |
| lets only those who may do it change a run | 401, 403 and 404, with nothing sent to the orchestrator |
| refuses a request that is not valid | 400, and 404 for another project's workflow, story, task or run |
| starts a run of a task and of a workflow template | both are accepted |
| passes a refusal of the orchestrator on | status and body are unchanged, nothing is recorded |
| answers 502 to an answer it cannot use | a 401 is never passed on |
| answers 503 when the orchestrator is not there | unreachable, slow and not set up |
| shows a run with its steps, events, evaluations and changes | order and the 1000 event limit |
| lists the runs of a project | order, paging, filters and archived projects |
| takes reports of changes from the orchestrator only | the shared token is required |
| streams run and step events | members get them, outsiders do not |

`runs.test.ts` and `events.test.ts` cover the new schemas. To rerun: `npm test`, then `npm run db:up` and
`npm run test:db`.

## Known limitations and follow-ups

- #29 and #30 must serve the four orchestrator routes and call the report route. Neither issue describes this contract
  yet.
- Starting a run adds nothing to the story's activity. That is left to the run lifecycle (#29).
- A start that times out may still have created a run. Clients should read the run list before trying again.
- Live events reach the clients of one API process only, as before.
- Run feedback, reporting of activity and changes, and the list of runs waiting for VS Code belong to #30 and #44.
