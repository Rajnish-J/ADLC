# RBAC enforcement

## Overview

The API knew who was calling, but not what they may do. This work adds one shared set of rules, a guard for API services
and a component that hides controls in the web app. The decision record is
[ADR 0010](../../adr/0010-role-based-access-control.md).

It is a **foundation**: the project, story, run and repository services and pages it protects do not exist yet. So #15
stays open, with three of its six criteria partly met.

- Sub-issue: [#15 RBAC enforcement](https://github.com/Rajnish-J/ADLC/issues/15)
- Parent spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66). This work covers
  **only #15**.
- Branch: [`feat/rbac-enforcement`](https://github.com/Rajnish-J/ADLC/tree/feat/rbac-enforcement)

## What was built

### #15 RBAC enforcement (`09aa21c`)

```mermaid
flowchart LR
  M[PERMISSION_MATRIX] --> C["can()"]
  C --> A["assertCan() in API services"]
  C --> W["Can component in the web app"]
  A -- refused --> E[403 forbidden]
```

**Rules** (`packages/contracts/src/rbac.ts`)

- `PERMISSION_MATRIX` has one row per permission and one column per role. Each cell is `yes`, `own` or `no`.
- `can(actor, permission, target?)` reads it. An `own` cell needs a target that belongs to the actor. Without a target
  the answer is no.
- `canTransitionStory`, `assignableRoles`, `canChangeMember` and `canUseAgent` cover the rules a table cannot hold.
- `actorFor(user, projectRole)` makes the actor.

**API** (`apps/api/src`)

- `auth/access.ts`: `loadProjectAccess(db, me, key)` returns the project and the actor. It answers 404 for a project
  that is missing, archived, in another organization or hidden from the caller. `assertCan` throws a 403.
- `errors.ts`: `HttpError`, `forbidden()`, `notFound()` and `sendError`, one error handler. It replaces two inline
  handlers in the token and `/me` routes.

**Web** (`apps/web/src/components/Can.tsx`)

- `<Can>` shows its children only when `can()` says yes, or else an optional `fallback`. It works in server and client
  components.

## Files changed

| Area | Files |
|---|---|
| Contracts | `v2/packages/contracts/src/rbac.ts`, `errors.ts`, `index.ts`, `roles.ts` (a comment), `docs/api/contracts.md` (generated) |
| API | `v2/apps/api/src/auth/access.ts`, `errors.ts`, `auth/tokenRoutes.ts`, `users/routes.ts` |
| Web | `v2/apps/web/src/components/Can.tsx` |
| Config | `v2/tsconfig.json`: the `jsx` option, so that a test can import a `.tsx` file |
| Tests | `rbac.test.ts`, `access.db.test.ts`, `errors.test.ts`, `Can.test.ts` |
| Docs | `docs/adr/0010-role-based-access-control.md`, `docs/adr/README.md` |

## Decisions

Made by the owner:

- Build the foundation only, without a sample feature.
- Use v1's rules, plus `run.start`, `run.cancel` and `run.approve`.
- Only org admins create projects.
- A person's own account (access tokens, signing out) needs no permission.
- Merge this now and keep #15 open.

Made during implementation:

- A project the caller may not see is a 404, as in v1.
- The API's error class is `HttpError`, because `ApiError` is the type of the response body.

## How to use it

In a service that changes something:

```ts
await db.transaction(async (tx) => {
  const { project, actor } = await loadProjectAccess(tx, me, key)
  assertCan(actor, 'project.update')
  // write
})
```

For a permission that developers have only on their own work, pass the owner:
`assertCan(actor, 'story.edit', { ownerId: story.assigneeId })`. The routes need `app.setErrorHandler(sendError)`.

In the web app:

```tsx
<Can actor={actor} permission="story.create">
  <button>New story</button>
</Can>
<button disabled={!can(actor, 'run.approve')}>Approve</button>
```

There is nothing to configure and no migration to run. To change a rule, edit the matrix, the table in `rbac.test.ts` and
the ADR, then run `npm run docs:api` in `v2/`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #15 | A shared matrix covers org_admin, owner, lead, developer and viewer | `PERMISSION_MATRIX` in `rbac.ts` | `rbac.test.ts` | Done |
| 2 | #15 | `can()` is generated from the matrix and used by API services and web controls | `can()` reads the matrix; `assertCan` and `<Can>` call it | `rbac.test.ts`, `access.db.test.ts`, `Can.test.ts` | **Partial:** no real service or page uses it yet |
| 3 | #15 | Every mutating service checks permission | `loadProjectAccess`, `assertCan` | `access.db.test.ts`, with a sample service defined in the test | **Partial:** the services come with #20, #21, #23, #24 and #26 |
| 4 | #15 | 403 responses use the shared error contract | `ApiErrorSchema`, `forbidden()`, `sendError` | `errors.test.ts`, "answers 403 with the shared error body..." | Done |
| 5 | #15 | Table-driven tests cover each role against each permission | | `rbac.test.ts`: 21 permissions × 5 roles and a non-member | Done |
| 6 | #15 | The web hides or disables controls the role cannot use | `<Can>`, `can()` | `Can.test.ts` | **Partial:** the pages come with #70 |
| 7 | #66 | RBAC is enforced in services, not only routes | As 3 | As 3 | Open, as 3 |

## Test report

Run in `v2/` against a temporary Postgres. The Python checks ran in `v2/services/orchestrator`.

| Command | Result |
|---|---|
| `npm run lint` | pass (27s) |
| `npm run typecheck` | pass (35s) |
| `npm test` | pass: 30 files, 555 tests (24s) |
| `npm run build` | pass (9s) |
| `npm run db:migrate` and `db:seed`, twice each, on an empty database | pass |
| `npm run test:db` | pass: 14 files, 164 tests (29s) |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:api:check`, `npm run docs:lint` | pass |
| `node docs/wayfinder/plan.test.mjs` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` | pass |
| `pytest`, on Windows | **1 of 36 fails every time, and another failed once** |

This branch changes no Python code. The two failures on the author's Windows PC:

- `test_missing_settings_stop_the_service_with_a_message` fails every time. It starts Python with an empty environment,
  and without `SYSTEMROOT` Windows cannot load its networking (`WinError 10106`). With `SYSTEMROOT` set, the service
  prints the expected message. The same Python code passed on Linux in the CI of
  [#97](https://github.com/Rajnish-J/ADLC/pull/97).
- `test_the_app_reads_the_environment_when_it_starts` failed in the first of 8 full runs and passed in the other 7. The
  cause is unknown.

The CI link check (`lychee`) was not run locally; CI runs it on the pull request.

New tests:

- `packages/contracts/src/rbac.test.ts`: every permission for every role and a non-member, against a table written by
  hand; own, unassigned and missing targets; story moves; member changes; minimum roles of agents.
- `apps/api/src/auth/access.db.test.ts`: who can load a project; a service refuses without a route and writes nothing;
  the 403 body; a role change counts on the next request.
- `apps/api/src/errors.test.ts`: known errors keep their message, unknown ones reveal nothing.
- `apps/web/src/components/Can.test.ts`: shown, hidden and fallback.

Giving developers `project.update` in the matrix on purpose made both `rbac.test.ts` and `access.db.test.ts` fail.

## Known limitations and follow-ups

- Nothing forces a service to call the guard. Reviews of #20, #21, #23, #24 and #26 must check it.
- Issues that wait for #15 stay blocked on the board until it is closed.
- #20 must also keep the last owner of a project from being removed.
- The Python orchestrator has no permission rules yet
  ([#31](https://github.com/Rajnish-J/ADLC/issues/31)).
- The two Python test failures on Windows, above, are not fixed.
