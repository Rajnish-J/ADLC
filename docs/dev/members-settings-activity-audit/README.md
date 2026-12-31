# Members, settings, activity and audit

## Overview

The API could already manage members, archive a project and list its audit log, but the web app only showed two
read-only lists and a form for the name and description. Now owners administer a project in the browser. They can also
limit which coding agents in VS Code (*harnesses*) its runs may use, and the orchestrator enforces that.

- Spec: [#70](https://github.com/Rajnish-J/ADLC/issues/70), Web application
- Sub-issue: [#36](https://github.com/Rajnish-J/ADLC/issues/36)
- Branch: [`feat/members-settings-activity-audit`](https://github.com/Rajnish-J/ADLC/tree/67a50106dbe8d2376b36373d26bb4f5ef36488d0)

## What was built

Commit [`606121b`](https://github.com/Rajnish-J/ADLC/commit/606121b), plus the commits that add these docs.

| Page, under `/projects/:key` | What |
| --- | --- |
| `/members` | The members with their roles. Those who may, add people, change roles and remove members |
| `/settings` | The key (read-only), name and description, allowed harnesses, and archiving |
| `/activity` | A feed of sentences, or with `?view=audit` the audit log as a table with old and new values. Both have filters for person, kind of change and action |

The rule for allowed harnesses is new in the contracts and the orchestrator. The gateway needed no new route, and there
is no migration: the list is the key `allowedHarnesses` in `projects.settings`.

## How it fits together

```mermaid
flowchart LR
  S["/settings"] -->|PATCH project| API --> P[(projects.settings)]
  M["/members"] -->|POST, PATCH, DELETE members| API
  API --> L[(audit_log)]
  L -->|GET audit| A["/activity: feed or table"]
  P --> O["Orchestrator: require_allowed"]
  O -->|409 harness_not_allowed| R[Start or claim a run]
  P --> E["Workflow editor: hint"]
```

- **Permissions come from the contracts.** `canChangeMember` decides per row, so a lead sees controls only for
  developers and viewers. The API checks everything again.
- **People who take away their own access are warned.** After leaving a project they go to the list of projects, unless
  they are an org admin and still see it.
- **Tables become lists by the width of the content**, not of the window, because the sidebar takes much of a tablet.
- **Filters live in the address.** What the API would refuse counts as no filter. Another kind of change drops an
  action that cannot happen to it.
- **`activity.ts` has a sentence for each action.** An action it does not know is shown as plain words, so a new one
  never breaks the page. Add new actions there, and the filters offer them too.
- **Allowed harnesses are checked at the start and at the claim of a run**, before the check for an open window. A list
  that is missing or empty allows all. Runs that were already claimed go on.

## Decisions

| Decision | Why |
| --- | --- |
| The key is read-only | Story names and page addresses are made from it, and the API refuses a change. Chosen by the author |
| Allowed harnesses are saved and enforced | A setting that runs ignore would mislead. Chosen by the author |
| Archive only, after typing the key | The API cannot restore a project, and the dialog says so. Chosen by the author |
| "Invite" adds someone who has an account | That is what the API does. No email is sent |
| One Activity tab with two views | Both read the same log, which only leads, owners and org admins may see |

Changes to earlier behaviour, all approved:

- A run that needs a harness outside the list is refused with 409 `harness_not_allowed` and `details.notAllowed`.
- `PATCH /projects/:key` refuses a malformed `settings.allowedHarnesses` with 400. Other settings are still free-form.
- `MemberRows` and `ActivityRows` are gone from `lists.tsx`. Their test cases moved to the tests of the new pages.
- The Activity tab says "created the project" where it said "project created". `projects.spec.ts` follows.

## Files changed

| Path | Content |
| --- | --- |
| `v2/apps/web/src/app/(app)/projects/[key]/members/` | Table, role select, dialog to add someone, and the rules without React |
| `v2/apps/web/src/app/(app)/projects/[key]/settings/` | Key, allowed harnesses, archive |
| `v2/apps/web/src/app/(app)/projects/[key]/activity/` | Feed, audit table, filters, and the sentences without React |
| `v2/apps/web/src/app/(app)/projects/[key]/workflow/` | The editor gets the allowed harnesses. The run filter uses `PillLinks` |
| `v2/apps/web/src/components/` | `SearchSelect`, `PillLinks`, `ui/table`, and the hint in `workflow/editor.ts` |
| `v2/packages/contracts/src/projects.ts` | `AllowedHarnessesSchema`, `allowedHarnessesOf` |
| `v2/services/orchestrator/app/` | `require_allowed` in `harness/windows.py`, called in `runs/runner.py` |
| `v2/e2e/members.spec.ts` | Browser test of the whole flow |
| `docs/api/contracts.md` | Generated |

## Run it

Set up `v2/.env` and the database with the [install guide](../../INSTALL.md), then from `v2/`:

```sh
npm run dev:api
npm run dev:web
npm run dev:orchestrator
```

Open `http://localhost:3000/projects/DEMO/members`. There are no new environment variables.

| Who | Members | Settings | Activity |
| --- | --- | --- | --- |
| Org admin, owner | Every role | Change | See |
| Lead | Developers and viewers | Read | See |
| Developer, viewer | Read | Read | No access |

To limit the harnesses over the API, send this to `PATCH /api/v1/projects/:key`. `null` allows all again:

```json
{ "settings": { "allowedHarnesses": ["claude-code", "copilot"] } }
```

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | #36 | Members table with role changes and removal | `members/MembersTable.tsx`, `members.ts` | `members.test.ts`; `members.spec.ts` changes a role and removes a member | Done |
| 2 | #36 | Settings for name, key, archive and allowed harnesses | `settings/`, `require_allowed` | `settings.test.ts`, `ProjectView.test.ts`, `lifecycle.db.test.ts`, `test_harness_db.py`; `members.spec.ts` saves harnesses and archives. The key is shown, not changed, by decision of the author | Done |
| 3 | #36 | Activity feed and audit table with filters | `activity/` | `activity.test.ts`; `members.spec.ts` filters and opens an entry | Done |
| 4 | #36 | Controls are permission-gated | `rolesFor`, `mayRemove`, `Can`, `audit.view` | `members.test.ts`, `settings.test.ts` and `project.test.ts` per role | Done |
| 5 | #36 | E2E covers inviting a member and changing a role | `v2/e2e/members.spec.ts` | Passed locally; runs in the `Browser` CI job | Done |
| 6 | #70 | Sign in with Google and GitHub from the browser | `server/auth/` | Stubbed providers only, never real credentials | Open |
| 7 | #70 | Core journey: project, story, run, approve | The web parts exist | A run cannot be started from the web, and no test takes one story through all of it | Open |
| 8 | #70 | Controls are permission-gated | Member, settings and activity controls added here | As 4. The remaining controls come with #37 and #39 | Open |

## Test report

| Command (in `v2/` unless noted) | Result |
| --- | --- |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass |
| `npm test` | 1259 passed, 81 files |
| `npm run test:db` on the hosted database | 477 passed, 37 files |
| `npm run test:e2e` | 4 passed. The orchestrator ran from its virtual environment, as `uv` is not installed on that machine |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` in `services/orchestrator` | pass |
| `pytest` in `services/orchestrator` on the hosted database | 447 passed, none skipped, in two parts (15 and 432) |

New and changed tests:

| File | Proves |
| --- | --- |
| `members/members.test.ts` | Which rows each role can change, the warnings, and who can be added |
| `settings/settings.test.ts` | The controls per role, the read-only key, and known and unknown harnesses |
| `activity/activity.test.ts` | The sentences, filters and address, the table with its values, and pages that merge |
| `components/workflow/editor.test.ts` (one new) | The hint about a harness that is not allowed |
| `projects.test.ts` in the contracts, `lifecycle.db.test.ts` (new cases) | The list is saved, emptied, removed, and refused when malformed |
| `test_harness_db.py` (one new) | Refusal at the start and at the claim, and no limit without a list |
| `project.test.ts` (changed, approved) | The member and activity cases moved to the new files |
| `e2e/members.spec.ts` | Add a member, change the role, keep the last owner, filter the activity, remove, limit harnesses, archive |
| `e2e/projects.spec.ts` (changed, approved) | The new sentence on the Activity tab |

Checked by hand in Chromium: the pages as admin (360, 768 and 1440px, light), owner (1440px, dark) and developer
(360px, light), and adding a member and changing a role with the keyboard only.

## Known limitations and follow-ups

- An archived project cannot be restored, neither in the app nor over the API.
- There are no email invitations. Someone must sign in once before they can be added.
- The activity follows changes of the project and its stories live. Changes to runs, memory and the repository show up
  after a reload.
- The activity loads every story of the project to name them. Workflows and runs are not named in the feed.
- The sidebar entry "Activity" stays off: the API has no log across projects.
- The VS Code extension does not know the allowed harnesses yet. It gets the 409 (spec
  [#72](https://github.com/Rajnish-J/ADLC/issues/72)).
