# RBAC enforcement

## Overview

The API knew who was calling, but not what they may do. This work adds one shared set of rules, a guard for API services
and a component that hides controls in the web app. The decision record is
[ADR 0010](../../adr/0010-role-based-access-control.md).

It came in two parts: the rules and guards ([#98](https://github.com/Rajnish-J/ADLC/pull/98)), then a first feature that
uses them, viewing and editing a project. The other project, story, run and repository services come with their own issues.

- Sub-issue: [#15 RBAC enforcement](https://github.com/Rajnish-J/ADLC/issues/15)
- Parent spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66). This work covers
  **only #15**.
- Branches: [`feat/rbac-enforcement`](https://github.com/Rajnish-J/ADLC/tree/5fcdbf3e123035ff7afcfd40bb3911ca753fba7b), then
  [`feat/rbac-project-details`](https://github.com/Rajnish-J/ADLC/tree/510fd1efb96b5e57257b2c3239cf17e5b5e9f302)

## What was built

### #15 The rules and guards (`09aa21c`)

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

### #15 The project service and page (`f78498a`)

- `GET /projects/:key` answers the project and the caller's role. `PATCH /projects/:key` changes its name or description.
  Both are in `apps/api/src/projects/`. The service checks `project.update`, not the route, and writes a
  `project.updated` audit entry with the old and new values. A change that changes nothing is not recorded.
- `/projects/[key]` in the web app shows the project. Only someone who may change it gets the form.
- `getFromApi` now shows the 404 page when the API answers 404.
- `apps/api/src/auth/permissionChecks.test.ts` fails when a file writes to the database without calling `assertCan()`,
  unless it is on a short list of exceptions.

## Files changed

| Area | Files |
|---|---|
| Contracts | `v2/packages/contracts/src/rbac.ts`, `errors.ts`, `projects.ts`, `index.ts`, `roles.ts` (a comment), `docs/api/contracts.md` (generated) |
| API | `v2/apps/api/src/auth/access.ts`, `errors.ts`, `auth/tokenRoutes.ts`, `users/routes.ts`, `projects/`, `app.ts` |
| Web | `v2/apps/web/src/components/Can.tsx`, `app/projects/[key]/`, `server/auth/getFromApi.ts` |
| Config | `v2/tsconfig.json`: the web app's tests are type-checked by the web app's own config only, which has the browser types |
| Tests | `rbac.test.ts`, `access.db.test.ts`, `errors.test.ts`, `Can.test.ts`, `projects.db.test.ts`, `permissionChecks.test.ts`, `ProjectView.test.ts`, `projects.test.ts`, `session.test.ts` |
| Docs | `docs/adr/0010-role-based-access-control.md`, `docs/adr/README.md` |

## Decisions

Made by the owner:

- Build the foundation first, then complete the issue.
- Use v1's rules, plus `run.start`, `run.cancel` and `run.approve`.
- Only org admins create projects.
- A person's own account (access tokens, signing out) needs no permission.

Made during implementation:

- The first feature is a project's name and description, the smallest one that needs a role. It takes that part of
  [#20](https://github.com/Rajnish-J/ADLC/issues/20) early.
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

To try it, sign in with the [dev bypass](../env-gated-dev-bypass/README.md) and open
`http://localhost:3000/projects/DEMO` as the owner and then as the developer.

There is nothing to configure and no migration to run. To change a rule, edit the matrix, the table in `rbac.test.ts` and
the ADR, then run `npm run docs:api` in `v2/`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #15 | A shared matrix covers org_admin, owner, lead, developer and viewer | `PERMISSION_MATRIX` in `rbac.ts` | `rbac.test.ts` | Done |
| 2 | #15 | `can()` is generated from the matrix and used by API services and web controls | `can()`; `updateProject()` through `assertCan`; the project page through `<Can>` | `rbac.test.ts`, `projects.db.test.ts`, `ProjectView.test.ts` | Done |
| 3 | #15 | Every mutating service checks permission | `updateProject()`; own-account services are exempt (ADR 0010) | `permissionChecks.test.ts`; `projects.db.test.ts` calls the service without a route | Done |
| 4 | #15 | 403 responses use the shared error contract | `ApiErrorSchema`, `forbidden()`, `sendError` | `errors.test.ts`, `projects.db.test.ts` | Done |
| 5 | #15 | Table-driven tests cover each role against each permission | | `rbac.test.ts`: 21 permissions × 5 roles and a non-member | Done |
| 6 | #15 | The web hides or disables controls the role cannot use | `ProjectView.tsx` | `ProjectView.test.ts`; run in the real app | Done |
| 7 | #66 | RBAC is enforced in services, not only routes | As 3 | As 3 | Done |

## Test report

Run in `v2/` against a temporary Postgres. The Python checks ran in `v2/services/orchestrator`.

| Command | Result |
|---|---|
| `npm run lint`, `typecheck`, `build` | pass |
| `npm test` | pass: 32 files, 568 tests, three runs in a row |
| `npm run db:migrate` and `db:seed`, twice each, on an empty database | pass |
| `npm run test:db` | pass: 15 files, 172 tests |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:api:check`, `npm run docs:lint` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` | pass |
| `pytest`, on Windows | 35 of 36 pass; the known Windows failure below |

`npm test` can time out when it runs next to lint, typecheck and the database tests on a slow machine. The first test in
`errors.test.ts` then exceeded 5 seconds, because it pays for loading Fastify. In a normal run it takes under a second.

This work changes no Python code. `test_missing_settings_stop_the_service_with_a_message` fails every time on Windows,
because it starts Python without `SYSTEMROOT`. It passes in CI on Linux.

In the running app, in dev mode with the seeded users:

| User | Project page | Saving |
|---|---|---|
| Asha (org admin, not a member) | form | 200 |
| Owen (owner) | form | 200 |
| Devi (developer) | read-only | 403 `forbidden` |
| Signed out | sent to `/login` | not tried |

During the first part, `test_the_app_reads_the_environment_when_it_starts` also failed, once in 8 runs and for an unknown
reason. It has not failed since.

New tests:

- `packages/contracts/src/rbac.test.ts`: every permission for every role and a non-member, against a table written by
  hand; own, unassigned and missing targets; story moves; member changes; minimum roles of agents.
- `apps/api/src/auth/access.db.test.ts`: who can load a project; a service refuses without a route and writes nothing;
  the 403 body; a role change counts on the next request.
- `apps/api/src/errors.test.ts`: known errors keep their message, unknown ones reveal nothing.
- `apps/web/src/components/Can.test.ts`: shown, hidden and fallback.
- `apps/api/src/projects/projects.db.test.ts`: read and change as every role, through the route and straight at the
  service; the audit entry; bad input.
- `apps/api/src/auth/permissionChecks.test.ts`: no file writes without a check. Removing the check from the project service
  on purpose made it fail.
- `apps/web/src/app/projects/[key]/ProjectView.test.ts`: which roles get the form.

Giving developers `project.update` in the matrix on purpose made both `rbac.test.ts` and `access.db.test.ts` fail.

## Known limitations and follow-ups

- `permissionChecks.test.ts` looks at whole files. A second, unchecked function in a file that has a check still needs a
  reviewer.
- #20 still has to add listing, creating and archiving projects, settings and members. Nothing links to the project page
  until there is a list.
- Two people who edit a project at the same time: the last one to save wins.
- #20 must also keep the last owner of a project from being removed.
- The Python orchestrator has no permission rules yet
  ([#31](https://github.com/Rajnish-J/ADLC/issues/31)).
- The two Python test failures on Windows, above, are not fixed.
