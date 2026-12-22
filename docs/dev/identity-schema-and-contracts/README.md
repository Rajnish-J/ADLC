# Identity schema and contracts

## Overview

This completes the tables for organizations, users, projects and members, and gives them shared contracts. The API, the
web app and the extension can now use the same types and validation for that data.

- Sub-issue: [#6 Identity, org, project and membership schema](https://github.com/Rajnish-J/ADLC/issues/6)
- Parent spec: [#65 Data model and shared contracts](https://github.com/Rajnish-J/ADLC/issues/65). This work covers
  **only #6**. Stories (#51), agents and runs (#7), and memory and repositories (#8) are still to do.
- Branch: `feat/identity-schema-and-contracts`, [PR #80](https://github.com/Rajnish-J/ADLC/pull/80)

## What was built

### #6 Identity, org, project and membership schema (`5f3cbba`)

[#4](../foundation-developer-platform/README.md) had already created `organizations`, `users`, `projects` and
`project_members`, because the seed needs them. This work adds the rest:

- **`oauth_identities`** links a user to the Google and GitHub accounts they sign in with. One user can have several.
  The same provider account can belong to only one user. Deleting a user deletes their identities.
- **Contracts** in `v2/packages/contracts/src/`:

  | File | Exports |
  |---|---|
  | `roles.ts` | `ORG_ROLES`, `PROJECT_ROLES`, `OAUTH_PROVIDERS`, with a schema and a type for each |
  | `identity.ts` | `Organization`, `User`, `Me` and their schemas |
  | `projects.ts` | `Project`, `Member` and their schemas, and `PROJECT_KEY_PATTERN` |

- **One list per enum:** `schema.ts` builds the Postgres enums from `roles.ts`. `npm run db:generate` therefore builds the
  contracts package first.

No existing table or column changed.

## Files changed

| Area | Files |
|---|---|
| Contracts | `v2/packages/contracts/src/`, `package.json` (adds `zod`) |
| Database | `v2/apps/api/src/db/schema.ts`, `migrations/0001_oauth_identities.sql`, `package.json` (`db:generate`) |
| Tests | `identity.test.ts`, `projects.test.ts`, `migrate.db.test.ts`, `contracts.db.test.ts` |

`v2/package-lock.json` gains one package, `zod`.

## Architecture and decisions

```mermaid
erDiagram
  organizations ||--o{ users : has
  organizations ||--o{ projects : has
  users ||--o{ oauth_identities : "signs in with"
  users ||--o{ project_members : joins
  projects ||--o{ project_members : has
  oauth_identities {
    oauth_provider provider PK
    text provider_account_id PK
    text email
    uuid user_id FK
    timestamptz created_at
  }
```

| Decision | Choice | Why |
|---|---|---|
| Provider column (author) | Postgres enum `oauth_provider`, a third enum beyond the two in #6 | The database refuses unknown providers, as it does for roles |
| Identity email (author) | Required and lowercase | Same rule as `users.email`. #9 can relax it |
| `Me` (author) | User and organization | Capabilities need the permission matrix from #15 |
| Key of `oauth_identities` | `provider` and `provider_account_id` | #65 asks for it, and no other table needs a separate id |
| Dates in contracts | ISO 8601 strings | That is what JSON carries; the database rows hold `Date` objects |

## How to run and use it

To add the new table to an existing local database, run this in `v2/`:

```bash
npm install
npm run db:migrate
```

Validate data and get its type from the same package:

```ts
import { MeSchema, type Me } from '@adlc/contracts'

const me: Me = MeSchema.parse(await response.json())
```

The schemas drop fields they do not know, such as `orgId` on a user row.

To add a role or a provider, change the list in `roles.ts`, then follow
[Changing the schema](../foundation-developer-platform/README.md#changing-the-schema).

## Traceability

| # | Source | Criterion | Implementation | Proof | Status |
|---|---|---|---|---|---|
| 1 | #6 | Tables `organizations`, `users`, `oauth_identities`, `project_members` | `schema.ts`, migrations `0000` (from #4) and `0001` | `migrate.db.test.ts`: exact table list, identity rules | Done |
| 2 | #6 | `users` has unique lowercase email, display name, avatar URL, org role | `schema.ts` (from #4), `UserSchema` | `migrate.db.test.ts`: unique index, mixed case refused; `contracts.db.test.ts` | Done |
| 3 | #6 | `projects` has key, name, description, settings JSON, archived_at | `schema.ts` (from #4), `ProjectSchema` | `contracts.db.test.ts`: active and archived project | Done |
| 4 | #6 | Enums `org_role` and `project_role` | `roles.ts`, used by `schema.ts` | `migrate.db.test.ts`: exact enum values; `identity.test.ts` | Done |
| 5 | #6 | Contracts export `Me`, `User`, `Project`, `Member`, role unions and Zod schemas | `identity.ts`, `projects.ts`, `roles.ts` | `identity.test.ts`, `projects.test.ts` | Done |
| 6 | #6 | Indexes for lookup by email and by project membership | `users_email_unique`, `project_members` primary key and `project_members_user_id_idx` (from #4) | `migrate.db.test.ts`: index list | Done |
| 7 | #6 | Migration tests and contract tests pass | The four test files above | 78 unit and 14 database tests pass | Done |

The acceptance criteria of #65 itself stay open until #51, #7 and #8 are done.

## Test report

Run on 2026-12-22 at `5f3cbba` in a clean clone with Node 24.22.2, using the commands from `ci.yml`. Several commands ran at
the same time, so each time is higher than it would be alone.

| Command | Result | Time |
|---|---|---|
| `npm ci` | Pass | 10 s |
| `npm run lint` | Pass | 6 s |
| `npm run typecheck` | Pass | 16 s |
| `npm test` | 78 of 78 pass, 10 files | 6 s |
| `npm run build` | Pass | 8 s |
| `npm run db:migrate` and `db:seed`, twice each | Pass; still 1 organization, 3 users, 1 project, 2 members | 14 s |
| `npm run test:db` | 14 of 14 pass, 3 files | 5 s |
| `npm run db:generate -w @adlc/api` | Pass; nothing left to generate | 2 s |
| `uv sync --locked`, `ruff check`, `ruff format --check` | Pass | under 1 s |
| `uv run mypy` | Pass | 11 s |
| `uv run pytest` | 12 of 12 pass | 3 s |

| Test file in `v2/` | What it proves |
|---|---|
| `packages/contracts/src/identity.test.ts` (new) | Role and provider lists; which users and `Me` values are valid |
| `packages/contracts/src/projects.test.ts` (new) | Which projects, keys, dates and members are valid |
| `apps/api/src/db/contracts.db.test.ts` (new) | Seeded rows, sent as JSON, match the contracts |
| `apps/api/src/db/migrate.db.test.ts` (extended) | The new table, enum and indexes; the rules for identities |

To rerun them: `npm test`, and `npm run test:db` with the database running.

## Known limitations and follow-ups

- **Sign-in without an email cannot be stored.** If #9 allows it, `oauth_identities.email` needs a migration.
- **The database does not check the format of project keys.** The contract does, so #20 must validate a key before saving it.
- **The same goes for avatar URLs and the email format.** The contract accepts only `http` and `https` avatars and valid
  addresses, so sign-in (#10, #11) must check them before saving a user.
- **No request schemas yet.** Inputs for creating and changing projects and members belong to #20.
- **No permissions yet.** The matrix and `can()` belong to #15, and capabilities on `Me` to #25.
