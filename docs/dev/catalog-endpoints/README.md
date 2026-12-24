# Catalog endpoints

- **Spec:** [#68 API gateway](https://github.com/Rajnish-J/ADLC/issues/68)
- **Sub-issue:** [#23 Catalog endpoints](https://github.com/Rajnish-J/ADLC/issues/23)
- **Branch:** [`feat/catalog-endpoints`](https://github.com/Rajnish-J/ADLC/tree/feat/catalog-endpoints), [PR #105](https://github.com/Rajnish-J/ADLC/pull/105)

## Overview

The catalog is the set of agents, skills and workflows a project can use. The web app
([#37](https://github.com/Rajnish-J/ADLC/issues/37)) and the VS Code extension
([#43](https://github.com/Rajnish-J/ADLC/issues/43)) need to list and configure it through the gateway. This change
adds those routes. There is no new user interface and no database migration: the tables came with
[#7](https://github.com/Rajnish-J/ADLC/issues/7).

**Create, update, enable and disable do not work end to end yet.** The orchestrator writes the catalog, and it serves
only `/health` until [#31](https://github.com/Rajnish-J/ADLC/issues/31). Until then those requests answer an error.
Listing and detail work now.

## What was built

### #23: Catalog endpoints ([`f99b462`](https://github.com/Rajnish-J/ADLC/commit/f99b462))

- List and detail for agents, skills and workflows, read from the database, each with its source.
- Create and update for platform agents, skills and workflows, carried out by the orchestrator.
- Enable or disable an agent for a project, and choose the default workflow.
- Audit entries for every accepted change.

## Files changed

| Area | Files |
| --- | --- |
| Contracts | `v2/packages/contracts/src/catalog.ts` |
| Catalog | `v2/apps/api/src/catalog/`: `routes.ts`, `service.ts`, `present.ts` |
| Orchestrator client | `v2/apps/api/src/orchestrator/client.ts` |
| Existing API files | `app.ts` (registers the routes) |
| Tests | `catalog/catalog.db.test.ts`, `packages/contracts/src/catalog.test.ts` |
| Docs | `docs/api/contracts.md` (generated), this page, `docs/DEVELOPMENT.md`, `docs/wayfinder/` |

## Architecture and decisions

```mermaid
sequenceDiagram
  participant C as Client
  participant G as Gateway
  participant O as Orchestrator
  participant D as Postgres
  C->>G: GET /api/v1/projects/KEY/agents
  G->>D: project, role, agents
  G-->>C: 200, the agents
  C->>G: POST /api/v1/projects/KEY/agents
  G->>D: project, role
  G->>O: POST /catalog/agents (token, user id)
  O->>D: writes the agent
  O-->>G: id
  G->>D: audit entry, then reads the agent
  G-->>C: 201, the agent
```

Decisions the author made during `/implement`:

| Question | Decision | Rejected |
| --- | --- | --- |
| Where do reads and writes go? | The gateway reads the database and sends writes to the orchestrator, as for runs | Forwarding reads too (nothing would work before #31). Writing from the gateway (the orchestrator owns these tables, see `SCHEMA.md`) |
| What is in scope? | The acceptance criteria, plus `isDefault` on a workflow update | Delete |
| How is an entry addressed? | By id | By slug, which a built-in, a platform and a repository entry can share |

Other behaviour:

- **A project sees built-in entries and its own.** Everything else answers 404.
- **Source.** Agents and skills store it. A workflow is `builtin` when it has no project, otherwise `platform`.
- **The workflow list holds the templates too**, because a run accepts them. A template and the project's copy of it can
  have the same name.
- **Only platform entries and the project's own workflows can be edited.** Others answer 403. Any visible agent can be
  enabled or disabled.
- **An agent the project never turned on is off.**
- **A slug never changes**, because workflows refer to it.
- **Audit entries are written after the orchestrator accepts.** They hold ids, slugs and field names, never
  instructions or specs.

Permissions are described in [ADR 0010](../../adr/0010-role-based-access-control.md), and the orchestrator's place in
[ADR 0008](../../adr/0008-orchestrator.md).

## How to run and use it

No new variables. The gateway uses `ORCHESTRATOR_URL` and `ORCHESTRATOR_TOKEN`.

```bash
cd v2
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev:api
```

All paths are under `/api/v1/projects/:key`. The bodies are in the [contracts reference](../../api/contracts.md).

| Route | Permission | Who has it |
| --- | --- | --- |
| `GET /agents`, `/agents/:id`, `/skills`, `/skills/:id`, `/workflows`, `/workflows/:id` | `project.view` | Every member |
| `POST /agents`, `PATCH /agents/:id`, `PUT /agents/:id/enabled` | `agent.configure` | Org admin, owner, lead |
| `POST /skills`, `PATCH /skills/:id` | `agent.configure` | Org admin, owner, lead |
| `POST /workflows`, `PATCH /workflows/:id` | `workflow.edit` | Org admin, owner, lead |

Lists leave out instructions and specs. A workflow update names the `version` it was based on:

```bash
curl -H "Authorization: Bearer $PAT" http://127.0.0.1:4000/api/v1/projects/DEMO/agents
curl -X PATCH -H "Authorization: Bearer $PAT" -H 'content-type: application/json' \
  -d '{"version":1,"isDefault":true}' http://127.0.0.1:4000/api/v1/projects/DEMO/workflows/$WORKFLOW_ID
```

### Contract for the orchestrator (#31)

The gateway sends `x-adlc-internal-token` and `x-adlc-user-id`. Every body holds `projectId`.

| Call | Body besides `projectId` | Answer |
| --- | --- | --- |
| `POST /catalog/agents` | `slug`, `name`, `description`, `instructions`, `minProjectRole`, `stage`, `executionTarget`, `tools`, `model` | `{ "id": "<uuid>" }` |
| `POST /catalog/skills` | `slug`, `name`, `description`, `instructions`, `minProjectRole` | `{ "id": "<uuid>" }` |
| `POST /catalog/workflows` | `spec` | `{ "id": "<uuid>" }` |
| `PATCH /catalog/agents/{id}`, `/catalog/skills/{id}` | the changed fields | any 2xx |
| `PATCH /catalog/workflows/{id}` | `version`, and `spec`, `isDefault` or both | any 2xx |
| `PUT /catalog/agents/{id}/enabled` | `enabled` | any 2xx |

The orchestrator must have written the change before it answers, because the gateway reads the entry right after. It
also has to:

- refuse a taken slug, an outdated `version` and a spec that names an unknown agent,
- take a workflow's name and description from its spec, and raise its `version` on each change,
- remove the old default when it sets a new one (the database allows one per project),
- turn a new agent on for its project, if it should start enabled. The gateway reports an agent without a
  `project_agents` row as off.

| The orchestrator | The caller gets |
| --- | --- |
| refuses with `{error, message, details}` | the same status and body |
| answers 401, an error in another shape, or a create without an `id` | 502 `bad_gateway` |
| does not answer within 30 seconds, or cannot be reached | 503 `orchestrator_unavailable` |

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #23 | List and get agents, skills and workflows with source badges | `catalog/service.ts`, `present.ts` | "lists what the platform and the project define…", "shows one agent, skill or workflow…" | Done |
| 2 | #23 | Create and update platform agents, skills and workflows | `createAgent`, `updateAgent` and the skill and workflow pairs | "creates and edits agents and skills…", "creates and edits workflows…", "edits only what was created in the platform" | Done (gateway side) |
| 3 | #23 | Enable or disable agents per project | `setAgentEnabled` | "enables and disables any visible agent for this project only" | Done (gateway side) |
| 4 | #23 | Facades call the orchestrator with the shared token and user id | `orchestrator/client.ts` | header checks in the create test | Done |
| 5 | #23 | Tests cover facade errors and permission checks | `catalog/catalog.db.test.ts` | the refusal, 502, 503 and "lets only those who may configure…" tests | Done |
| 6 | #23 | Mutations write audit entries with `recordAudit()` | `record` in `catalog/service.ts` | audit checks in the create, enable and workflow tests | Done |
| 7 | #68 | SSE delivers to authorized subscribers only | `events/routes.ts` | `events.db.test.ts` | Done (ticked earlier) |
| 8 | #68 | Every endpoint validates with `packages/contracts` | routes built so far | the memory and profile routes do not exist yet (#22, #25) | Open |
| 9 | #68 | Permissions are enforced in services | routes built so far | the same | Open |
| 10 | #68 | Errors use one envelope | routes built so far | the same | Open |

The spec says catalog routes call the orchestrator. Writes do; reads come from the database, by the decision above.

## Test report

Run on 2026-12-24 on Windows, against Postgres 16 with pgvector. All passed.

| Command (in `v2/`) | Result |
| --- | --- |
| `npm ci` | 82 s |
| `npm run lint` | pass, 12 s |
| `npm run typecheck` | pass, 23 s |
| `npm test` | 625 tests in 38 files, 15 s |
| `npm run build` | pass, 17 s |
| `npm run db:migrate` and `db:seed`, twice each, on a new database | pass, 4 s each |
| `npm run test:db` | 309 tests in 24 files, 44 s |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:api:check`, `npm run docs:lint` | pass |
| `uv sync --locked`, `ruff check`, `ruff format --check`, `mypy` (orchestrator) | pass |
| `uv run python -m pytest` (orchestrator) | 36 tests, 5 s |

The link check of CI (lychee) was not run locally.

A smoke test over HTTP on a seeded throwaway database answered 200 for the list and detail routes, and 503 for
disabling an agent with no orchestrator running.

New tests in `catalog/catalog.db.test.ts`, against a fake orchestrator:

| Test | What it proves |
| --- | --- |
| lists what the platform and the project define | All three sources and the enabled flag; no instructions or content hash |
| shows one agent, skill or workflow | Detail holds instructions or the spec |
| hides what belongs to another project | 404 on read and on change, also for an id that is not a uuid |
| creates and edits agents and skills | Method, path, headers, body and audit entries; no instructions in the audit log |
| enables and disables any visible agent | The project's setting changes, with before and after recorded |
| creates and edits workflows | New version and default; audit entries |
| edits only what was created in the platform | 403 for built-in and repository entries |
| lets only those who may configure | 401, 403 and 404, with nothing sent to the orchestrator |
| refuses a body that breaks the contract | 400 on every change |
| passes a refusal on | Status and body unchanged, nothing recorded |
| answers 502 | Wrong token, broken answer, create without an id |
| answers 503 | Slow, unreachable and not set up |

`packages/contracts/src/catalog.test.ts` has 6 tests for defaults, bad and unknown fields, the fixed slug, the
workflow version and default, and the enable body.

To rerun:

```bash
cd v2
npm run db:up
npm test
npm run test:db
```

If port 5432 is taken, set `POSTGRES_PORT` and the port in `DATABASE_URL` in `v2/.env`.

## Known limitations and follow-ups

- [#31](https://github.com/Rajnish-J/ADLC/issues/31) has to serve the routes above. Its description does not mention
  this contract.
- No delete for agents, skills or workflows.
- Catalog changes send no live event.
- `minProjectRole` is returned but does not hide entries from the list.
- A platform agent or skill belongs to one project.
