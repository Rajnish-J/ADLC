# Projects and members endpoints

- **Spec:** [#68 API gateway](https://github.com/Rajnish-J/ADLC/issues/68)
- **Sub-issue:** [#20 Projects and members endpoints](https://github.com/Rajnish-J/ADLC/issues/20)
- **Branch:** [`feat/projects-members-endpoints`](https://github.com/Rajnish-J/ADLC/tree/21a3580e24d92e947177b069f0f8b86a9befd04d)

## Overview

Before this change the API could read one project and change its name and description. It now lists, creates,
configures and archives projects, and manages who is a member. The web pages for projects
([#34](https://github.com/Rajnish-J/ADLC/issues/34)) and members
([#36](https://github.com/Rajnish-J/ADLC/issues/36)) are built on these routes. There is no new user interface here.

## What was built

### #20: Projects and members ([`b1888e1`](https://github.com/Rajnish-J/ADLC/commit/b1888e1))

- Contracts for creating and listing projects, for members, and `suggestProjectKey()`.
- The project service and routes. Every change runs in one transaction that locks the project, checks the permission,
  writes, records an audit entry, and after the commit publishes a `project.changed` event.
- The default board, workflow templates and built-in agents are set up by the project service, which the seed now uses
  too.
- The event stream also delivers events of archived projects, so that people hear of the archiving.

### Added while verifying

- [`5def145`](https://github.com/Rajnish-J/ADLC/commit/5def145): a test that the `created`, `member.added`,
  `member.updated` and `member.removed` events are published.
- [`d6cc6e6`](https://github.com/Rajnish-J/ADLC/commit/d6cc6e6): an orchestrator test that failed on Windows. It is
  not part of #20. See [Test report](#test-report).

## Files changed

| Area | Files |
| --- | --- |
| Contracts | `v2/packages/contracts/src/projects.ts`, `projects.test.ts` |
| API | `v2/apps/api/src/projects/service.ts`, `routes.ts`, `auth/access.ts`, `db/seed.ts` |
| API tests | `projects/lifecycle.db.test.ts`, `projects/members.db.test.ts`, `events/events.db.test.ts` |
| Orchestrator test | `v2/services/orchestrator/tests/test_service.py` |
| Docs | `docs/api/contracts.md` (generated), this page, `docs/DEVELOPMENT.md`, `docs/wayfinder/` |

There is no database migration and no new dependency or setting.

## Architecture and decisions

```mermaid
flowchart LR
  Client --> Routes[projects/routes.ts]
  Routes -->|validated input| Service[projects/service.ts]
  Service -->|one transaction| Lock[lock project] --> Check[loadProjectAccess and assertCan]
  Check --> Write[write] --> Audit[recordAudit]
  Service -->|after commit| Bus[EventBus] --> Stream[GET /api/v1/events]
```

- **One change at a time per project.** The project row is locked (`for no key update`) before the caller's role is
  read. Two owners who leave at once cannot leave the project without one, and nobody can edit a project that is being
  archived.
- **A project keeps an owner** ([ADR 0010](../../adr/0010-role-based-access-control.md)). Deleted accounts do not
  count.
- **Hidden means not found.** A project the caller may not see, and an archived one, answer 404. A lead is refused with
  403 before an email is looked up, so a refusal says nothing about who has an account.
- **The audit log holds no emails and no setting values.** It can never be edited, and settings are free-form, so only
  the names of the changed settings are recorded.
- **Project setup lives in the project service**, so the tests that require a permission check and an audit entry in
  every file that writes did not need a new exception.

Chosen by the repo owner while building:

| Question | Choice | Not chosen |
| --- | --- | --- |
| What "update settings" accepts | Any JSON object, merged at the top level; `null` removes a key | Name and description only; a typed schema that nothing uses yet |
| Project key | Optional, made from the name | Always required |
| How a member is named | Email | User id (there is no user list yet); either |
| Archiving | No restore; the event is still delivered | A restore route; no event |

## How to use it

Run it as described in [INSTALL.md](../../INSTALL.md): `npm run db:up`, `db:migrate`, `db:seed`, then `dev:api` in
`v2/`. All routes are under `/api/v1` and need a signed-in caller.

| Route | Who | Answer |
| --- | --- | --- |
| `GET /projects` | anyone signed in | `{ projects }`: the active projects they may see, by name |
| `POST /projects` | org admin | 201, the project; the caller becomes its owner |
| `GET /projects/:key` | members, org admin | the project and the caller's role |
| `PATCH /projects/:key` | owner, org admin | the changed project |
| `POST /projects/:key/archive` | owner, org admin | the project with `archivedAt` |
| `GET /projects/:key/members` | members, org admin | `{ members }`, without deleted accounts |
| `POST /projects/:key/members` | owner, lead, org admin | 201, the member |
| `PATCH /projects/:key/members/:userId` | owner, lead, org admin | the member |
| `DELETE /projects/:key/members/:userId` | owner, lead, org admin | 204 |

A lead may add, change and remove only developers and viewers.

| Error | When |
| --- | --- |
| 400 `invalid_request` | bad input, or settings over 16,384 characters of JSON |
| 403 `forbidden` | the role does not allow it |
| 404 `not_found` | no such project, member or user |
| 409 `key_taken` | the requested key is in use |
| 409 `already_member` | the person is a member already |
| 409 `last_owner` | the change would leave no owner |

With a personal access token:

```bash
curl -X POST http://127.0.0.1:4000/api/v1/projects \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"name":"Payment Service"}'

curl -X POST http://127.0.0.1:4000/api/v1/projects/PS/members \
  -H "authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"email":"developer@adlc.local","role":"developer"}'
```

The shapes are in the [contracts reference](../../api/contracts.md#projects).

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #20 | List, create and get projects; archive and update settings | `listProjects`, `createProject`, `getProject`, `updateProject`, `archiveProject` | `lifecycle.db.test.ts`, `projects.db.test.ts` | Done |
| 2 | #20 | Add, update and remove members with role validation | `addMember`, `updateMember`, `removeMember`, `canChangeMember` | `members.db.test.ts` | Done |
| 3 | #20 | Permissions enforced by #15; org admins see all projects | `lockProject`, `assertCan`, `can` | role tables and direct service calls; "lists the projects the caller may see" | Done |
| 4 | #20 | Mutations write audit entries and emit events | `record`, `announce` | audit assertions in both new files; `events.db.test.ts` covers all six events | Done |
| 5 | #20 | Contract tests cover success, forbidden and not-found cases | responses parsed with the contract schemas | `lifecycle.db.test.ts`, `members.db.test.ts` | Done |
| 6 | #68 | Every endpoint validates with `packages/contracts` | holds for the routes built so far | waits for [#21](https://github.com/Rajnish-J/ADLC/issues/21) to [#25](https://github.com/Rajnish-J/ADLC/issues/25) | Open |
| 7 | #68 | Permissions are enforced in services | holds for the routes built so far | waits for #21 to #25 | Open |
| 8 | #68 | Errors use one envelope | holds for the routes built so far | waits for #21 to #25 | Open |
| 9 | #68 | SSE delivers to authorized subscribers only | `events/routes.ts`, `canViewProject` | `events.db.test.ts` | Done |

## Test report

Run on Windows 11 with Node 24, in `v2/`. The database tests need `DATABASE_URL`.

| Command | Result |
| --- | --- |
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm test` | pass, 607 tests in 36 files |
| `npm run build` | pass |
| `npm run db:migrate` and `db:seed`, twice each on an empty database | pass |
| `npm run test:db` | pass, 220 tests in 19 files |
| `npm run db:generate -w @adlc/api` | no schema change |
| `npm run docs:lint`, `npm run docs:api:check` | pass |
| In `services/orchestrator`: `uv sync --locked`, `uv run ruff check .`, `uv run ruff format --check .` | pass |
| `uv run python -m mypy` | pass, 15 files |
| `uv run pytest` | pass, 36 tests |

Not run locally: `npm ci` and the link check of the Docs job. CI runs both on the pull request.

Two problems of the machine, not of this change:

- Windows Application Control blocks `mypy.exe`, so mypy was run as `python -m mypy`.
- `test_missing_settings_stop_the_service_with_a_message` started the service with an empty environment. Windows Python
  cannot load `asyncio` without `SYSTEMROOT`. The test now passes on that one variable and nothing else.

New and changed tests:

| Test file | What it proves |
| --- | --- |
| `projects/lifecycle.db.test.ts` | listing per role; creation with owner, board, workflows, agents and audit entry; key numbering and conflicts; settings merge, limits and redaction; who may archive |
| `projects/members.db.test.ts` | listing; add, change and remove with audit entries; what each role may give and take; the last owner, also under two requests at once; unknown users and bad input |
| `events/events.db.test.ts` | the archived, created and member events reach the right people |
| `contracts/src/projects.test.ts` | the new schemas, the settings limit and `suggestProjectKey` |

To run them again: `npm run db:up`, then `npm run test:db`.

## Known limitations and follow-ups

- A removed member gets no live event about their removal.
- An archived project cannot be restored.
- A project key cannot be changed. #36 lists that, so it needs an owner before that page is built.
- `GET /projects` has no paging.
- Projects created in a database that was never seeded start with no agents turned on.
- Settings have no schema. The tasks that read a setting should define and validate it.
