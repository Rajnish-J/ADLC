# Audit log

## Overview

The `audit_log` table existed, but ordinary sign-ins and sign-outs were not recorded, the VS Code extension could not be
told apart from other API clients, and nobody could read the log. This work adds one function that writes entries, records
the missing actions and adds an endpoint to read the log of a project.

- Sub-issue: [#16 Audit log](https://github.com/Rajnish-J/ADLC/issues/16)
- Parent spec: [#66 Authentication and identity](https://github.com/Rajnish-J/ADLC/issues/66)
- Branch: [`feat/audit-log`](https://github.com/Rajnish-J/ADLC/tree/9cbde5eb176739fca6c0a0230a05b110158421df)

## What was built

### #16 Audit log (`e0318ef`)

```mermaid
flowchart LR
  S[API service] -- "change + recordAudit(), one transaction" --> D[(audit_log)]
  D --> E["GET /projects/:key/audit"]
  E --> R[Owner, lead, org admin]
```

**Writing** (`apps/api/src/audit/record.ts`)

- `recordAudit(tx, entry)` is the only code that adds entries. The caller passes its transaction, so a change and its
  entry are saved together or not at all.
- `clientOf()` picks the client: `web` for a session and `api` for a token, unless the request says it is the extension.

**What is recorded**

| Action | When |
|---|---|
| `user.signed_in` (new) | Every sign-in, with the provider (`google`, `github` or `dev`) and the outcome |
| `user.signed_out` (new) | A sign-out that ended a session. Repeating it records nothing |
| `user.signed_out_everywhere`, `user.created`, `identity.linked` | As before |
| `token.created`, `token.revoked`, `project.updated` | As before |

Entries can never be deleted, so they hold no email, session id, token or hash.

**Reading** (`apps/api/src/audit/service.ts` and `routes.ts`)

- The service checks `audit.view`: owner, lead and org admins. Developers and viewers get 403. Someone who may not see the
  project gets 404.
- Entries come newest first. The cursor is an entry id, looked up in the same project, so a cursor of another project
  finds nothing. The existing index on project and time serves the query, so there is no migration.

## Files changed

| Area | Files |
|---|---|
| Contracts | `v2/packages/contracts/src/activity.ts`, `docs/api/contracts.md` (generated) |
| Audit | `v2/apps/api/src/audit/`: `record.ts`, `service.ts`, `routes.ts` |
| API | `v2/apps/api/src/app.ts`, `projects/`, and in `auth/`: `bearer.ts`, `sessions.ts`, `signIn.ts`, `tokens.ts`, `routes.ts`, `devRoutes.ts`, `tokenRoutes.ts` |
| Tests | `audit/service.db.test.ts`, `audit/auditCoverage.test.ts`, `auth/sessions.db.test.ts`, `auth/devSignIn.db.test.ts`, `auth/permissionChecks.test.ts` |
| Docs | `docs/adr/0010-role-based-access-control.md` |

## Decisions

Made by the owner:

- **Services that do not exist yet:** a shared writer and a guard test, instead of waiting for them. The criterion of #16
  was reworded to match, and #21, #23, #24 and #26 got an audit criterion of their own. #20 already had one.
- **Recognizing the extension:** a request header. Storing the client on the token would need a migration and a new field
  in the token form.
- **The endpoint** has pages, filters and names, which is what the audit table of
  [#36](https://github.com/Rajnish-J/ADLC/issues/36) needs.
- **`permissionChecks.test.ts`** has one more exception, the audit writer. It only adds the entry of a change that its
  caller has already checked. See [ADR 0010](../../adr/0010-role-based-access-control.md).

Made during implementation:

- Refused sign-ins are not recorded. Nothing changes, and often no organization is known.
- `createSession()` still records nothing. The sign-in routes use the new `startSession()`.

## How to use it

In a service that changes something, inside its transaction:

```ts
await recordAudit(tx, {
  orgId: project.orgId,
  projectId: project.id,
  actorId: me.user.id,
  action: 'story.updated',
  targetType: 'story',
  targetId: story.id,
  before: { title: 'Old' },
  after: { title: 'New' },
  client: clientOf(origin),
})
```

`origin` is `{ authMethod, client }`. A route takes them from `request.authMethod` and `request.auditClient`.

To read the log of a project:

```bash
curl -H "Authorization: Bearer $TOKEN" "http://127.0.0.1:4000/projects/DEMO/audit?limit=20&action=project.updated"
```

| Query | Meaning |
|---|---|
| `limit` | 1 to 100, default 50 |
| `before` | The `nextCursor` of the previous page |
| `action`, `actorId`, `targetType` | Exact filters. They can be combined |

The answer has `entries`, `actors` (id and display name) and `nextCursor`, which is null on the last page. In the browser
the path starts with `/api/v1`. An unknown or invalid query answers 400.

The extension sends `X-ADLC-Client: extension` with its token. The header only labels entries. The caller sets it, so it
proves nothing. It is ignored for sessions, and the web app's proxy does not pass it on.

There is nothing to configure and no migration to run.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #16 | `audit_log` records actor, action, target, before/after, client and timestamp | `recordAudit()`, `clientOf()` in `audit/record.ts`; `requireUser` in `auth/bearer.ts` | `audit/service.db.test.ts`: all fields, and `web`, `extension` and `api` | Done |
| 2 | #16 | Every existing mutation (auth, token and project) writes an entry, and a test fails when a new API file writes without one | `auth/sessions.ts`, `signIn.ts`, `tokens.ts`, `projects/service.ts` | `sessions.db.test.ts`, `devSignIn.db.test.ts`, `signIn.db.test.ts`, `tokens.db.test.ts`, `projects.db.test.ts`, `auditCoverage.test.ts` | Done (reworded, see below) |
| 3 | #16 | A project audit endpoint is readable by owner, lead and org admins | `GET /projects/:key/audit` in `audit/routes.ts` and `service.ts` | `audit/service.db.test.ts`: every role and a non-member | Done |
| 4 | #16 | Entries are never updated or deleted by application code | Trigger from migration 0004 | `db/audit.db.test.ts`, `auditCoverage.test.ts` | Done |
| 5 | #16 | Tests assert entries for representative actions | | The tests of rows 1 and 2 | Done |
| 6 | #66 | Auth and admin actions appear in the audit log | As 1 and 2. Editing a project is the only admin action so far | As 1 and 2 | Done |
| 7 | #66 | Both providers sign in end to end | Built in #10 to #12 | No recorded live run | Open |

Row 2 first read "Auth, member, story, workflow, run and repo mutations write an entry". Those other services do not exist
yet, so the rest moved to #20, #21, #23, #24 and #26.

## Test report

Run in `v2/` against Postgres in Docker. The Python checks ran in `v2/services/orchestrator`.

| Command | Result |
|---|---|
| `npm run lint`, `typecheck`, `build` | pass (25 s, 14 s, 12 s) |
| `npm test` | pass: 33 files, 570 tests (19 s) |
| `npm run test:db` | pass: 16 files, 185 tests (26 s) |
| `npm run db:migrate` and `db:seed`, twice each, on an empty database | pass |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:api:check`, `npm run docs:lint` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` | pass |
| `pytest`, on Windows | 35 of 36 pass; the known Windows failure below |

`test_missing_settings_stop_the_service_with_a_message` fails on Windows because it starts Python without `SYSTEMROOT`.
It failed before this work too and passes in CI on Linux. This work changes no Python code.

New tests:

- `audit/service.db.test.ts`: who may read the log; bad filters; each client, and a session that claims to be the
  extension; pages without gaps or repeats when entries share a time; each filter; no entries of another project.
- `audit/auditCoverage.test.ts`: every file that writes to the database records it, only the writer adds entries, and
  nothing changes or deletes them. Adding a file with an unrecorded write on purpose made it fail.
- `auth/sessions.db.test.ts`: sign-ins and the first sign-out are recorded, without the email or the session.
- `auth/devSignIn.db.test.ts`: a dev sign-in is recorded with provider `dev`.

To run the database tests again: `npm run db:up`, then `npm run test:db` in `v2/`, with `DATABASE_URL` set. If port 5432 is
taken, set `POSTGRES_PORT` and use the same port in `DATABASE_URL`.

## Known limitations and follow-ups

- `auditCoverage.test.ts` looks at whole files. A second, unrecorded change in a file that already records one still needs
  a reviewer.
- Sign-in and token entries belong to no project, so no endpoint shows them yet. An organization-wide view could go in
  [#25](https://github.com/Rajnish-J/ADLC/issues/25).
- The log of an archived project cannot be read here, because `loadProjectAccess()` does not find archived projects.
- [#42](https://github.com/Rajnish-J/ADLC/issues/42) must send the header, or the extension's changes are recorded as `api`.
- There is no screen yet. #36 adds it.
- #66 still needs a live sign-in with Google and GitHub.
