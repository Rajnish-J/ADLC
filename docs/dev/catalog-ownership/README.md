# Catalog ownership

## Overview

The catalog is the set of agents, skills and workflows a project can use. The orchestrator is the one writer of these
tables; the gateway (`apps/api`) reads them and forwards changes. The gateway's side came with
[the catalog endpoints](../catalog-endpoints/README.md), but the orchestrator did not serve them yet, so creating,
editing and enabling answered an error. This work adds those routes and lets the orchestrator check permissions again,
with a matrix generated from the one in `@adlc/contracts`.

- Sub-issue: [#31 Catalog ownership](https://github.com/Rajnish-J/ADLC/issues/31)
- Parent spec: [#69 Orchestrator and workflow engine](https://github.com/Rajnish-J/ADLC/issues/69). #31 is its last
  open sub-issue.
- Branch: [`feat/catalog-ownership`](https://github.com/Rajnish-J/ADLC/tree/eed7acd982651b71e702c8cf3f9e5eb8f1ca3fca)
- Background: [ADR 0008](../../adr/0008-orchestrator.md) (orchestrator),
  [ADR 0010](../../adr/0010-role-based-access-control.md) (permissions)

**Scope of "CRUD".** The orchestrator creates and updates. The gateway keeps reading from the database, and nothing
deletes a catalog entry yet. The repo owner chose this scope.

## What was built

### #31 Catalog ownership (`8aebf1a`)

| Part | What changed |
|---|---|
| Routes | `POST` and `PATCH` for agents, skills and workflows, and `PUT /catalog/agents/{id}/enabled` |
| Permissions | `app/rbac.json`, generated from `PERMISSION_MATRIX`, and `app/rbac.py` with the same `can()` |
| Drift | `scripts/rbac-json.mjs`, `npm run rbac:check` and a test that fails when the file is out of date |
| Tables | A `skills` mirror in `app/db/tables.py` |

No database migration, no new variable, and no change to the gateway.

## Files changed

| Area | Files (under `v2/`) |
|---|---|
| Orchestrator, new | `services/orchestrator/app/catalog/` (`routes.py`, `service.py`, `access.py`, `models.py`), `app/rbac.py`, `app/rbac.json` |
| Orchestrator, changed | `app/main.py`, `app/db/tables.py`, `app/security.py` (docstring), `SCHEMA.md` |
| Tooling | `scripts/rbac-json.mjs`, `scripts/rbac-json.d.mts`, `package.json` |
| Tests | `services/orchestrator/tests/test_catalog_routes_db.py`, `test_rbac.py`, `tests/rbac-json.test.ts` |

## Architecture and decisions

```mermaid
flowchart LR
  M["contracts/src/rbac.ts"] -->|npm run rbac:generate| J["app/rbac.json"]
  C[Client] --> G[Gateway: checks, audits]
  M --> G
  G -->|"/catalog/*, token and user id"| O[Orchestrator: checks again, writes]
  J --> O
  O --> D[(Postgres)]
  G -->|reads| D
```

Each change is one transaction:

1. Read the user's organization role and project role from the database.
2. Refuse with 404 when the user may not see the project, and with 403 when they lack `agent.configure` (agents and
   skills) or `workflow.edit` (workflows).
3. Check the entry and write.

A workflow update also locks the project row, so that two changes of the default do not meet.

Decisions the author made during `/implement` and `/ship-check`:

| Question | Decision | Rejected |
|---|---|---|
| Which endpoints? | The six the gateway calls | Reads and delete in the orchestrator as well |
| Who writes the audit log? | The gateway only, as before | A second entry from the orchestrator |
| Where is RBAC re-checked? | Catalog routes only | Also on run start, cancel and approval |
| Is a new agent on? | Yes, for its project | Off until someone enables it |
| Does #31's "CRUD" criterion count as met? | Yes, with the agreed scope | Keeping #31 open for delete and reads |

Choices within the plan:

- A workflow may be saved unfinished, or with a disabled agent. Starting a run still checks both. Saving refuses a spec
  of the wrong shape, and a slug the project cannot see.
- A workflow's name and description come from its spec. Every update raises `version` by one. The old default keeps
  its version.
- A project may use the slug of a built-in entry. It may not repeat one of its own.

## How to run and use it

Set `ORCHESTRATOR_URL` and `ORCHESTRATOR_TOKEN` as before, then:

```bash
cd v2
npm run db:up && npm run db:migrate && npm run db:seed
npm run dev:api
npm run dev:orchestrator
```

Clients call the gateway; the routes are listed in [the catalog endpoints](../catalog-endpoints/README.md):

```bash
curl -X POST -H "Authorization: Bearer $PAT" -H 'content-type: application/json' \
  -d '{"slug":"helper","name":"Helper","instructions":"Help.","stage":"plan"}' \
  http://127.0.0.1:4000/api/v1/projects/DEMO/agents
```

The orchestrator's own routes need `x-adlc-internal-token` and `x-adlc-user-id`, and a `projectId` in the body. A
create answers `201 {"id"}`; the others answer `204`.

| Status and code | When |
|---|---|
| 400 `invalid_request` | The body breaks the contract |
| 401 `unauthorized` | The token or user id is missing or wrong |
| 403 `forbidden` | The role may not do it, or the entry is built in or from a repository |
| 404 `not_found` | The project or entry is not visible to the user |
| 409 `slug_taken` | The project already has that slug |
| 409 `version_conflict` | The workflow changed since it was loaded |
| 409 `invalid_workflow` | Wrong shape (`bad_spec`) or an agent the project does not have (`unknown_agent`) |

After changing `PERMISSION_MATRIX`, run `npm run rbac:generate` and commit `rbac.json`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #31 | Workflows, agents and skills CRUD live in the orchestrator | `app/catalog/` | `test_catalog_routes_db.py` create, change and enable tests | Done, create and update only (see the scope above) |
| 2 | #31 | RBAC is re-checked with a generated `rbac.json` that matches `packages/contracts` | `app/rbac.py`, `catalog/access.py`, `scripts/rbac-json.mjs` | `test_rbac.py`, the role tests, `npm run rbac:check` | Done |
| 3 | #31 | A drift test fails when the generated matrix differs | `tests/rbac-json.test.ts` | Failed when one cell of the matrix was changed | Done |
| 4 | #31 | The gateway facades keep their existing signatures | No gateway file changed | `catalog/catalog.db.test.ts`; calls through the running gateway | Done |
| 5 | #31 | Tests cover CRUD, permissions and drift | The three test files above | All pass | Done |

The acceptance criteria of #69 were already met and ticked by earlier work.

## Test report

Run on 2026-12-25 against a new Postgres 16 with pgvector. All passed.

| Command (in `v2/`) | Result |
|---|---|
| `npm ci` | 82 s |
| `npm run lint` | pass, 12 s |
| `npm run typecheck` | pass, 20 s |
| `npm test` | 785 tests in 47 files, 11 s |
| `npm run build` | pass, 15 s |
| `npm run db:migrate` and `db:seed`, twice each | pass, 3 to 5 s each |
| `npm run test:db` | 394 tests in 31 files, 46 s |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run rbac:check`, `docs:api:check`, `docs:lint` | pass |
| lychee, offline, as in CI | 0 errors |
| `uv sync --locked`, `ruff check`, `ruff format --check`, `mypy` (orchestrator) | pass |
| `python -m pytest` (orchestrator, Linux container) | 441 tests, 97 s |

On the Windows machine used, Application Control blocked psycopg's library, so pytest ran in a `python:3.12-slim`
container against the same database. CI runs it on Linux too.

End to end, with the gateway on the host and the orchestrator image in a container: create and edit an agent, a skill
and a workflow, turn an agent off, and set a default workflow all succeeded and wrote audit entries. An old version
answered `version_conflict` and a repeated slug `slug_taken`.

| New test | What it proves |
|---|---|
| `test_catalog_routes_db.py`, agents and skills | Create, partial update, enable and disable, taken slugs |
| `test_catalog_routes_db.py`, workflows | Name from the spec, versions, one default, unknown agent, wrong shape |
| `test_catalog_routes_db.py`, permissions | Every route by role, hidden projects, no write after a refusal |
| `test_catalog_routes_db.py`, contract | Bad bodies answer 400; calls without the token answer 401 |
| `test_rbac.py` | `can()` for each role, `own`, and non-members |
| `rbac-json.test.ts` | The committed matrix matches the contracts |

To rerun:

```bash
cd v2
npm run db:up && npm test && npm run test:db
cd services/orchestrator && uv run pytest   # with DATABASE_URL set
```

## Known limitations and follow-ups

- No delete for agents, skills or workflows.
- An agent's `minProjectRole` is stored but nothing enforces it, neither here nor at the start of a run.
  [The run lifecycle](../run-lifecycle-durable-checkpoints/README.md) had noted this check for #31; it is not one of
  #31's criteria.
- Run and harness routes still rely on the gateway's permission check alone.
