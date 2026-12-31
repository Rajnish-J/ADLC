# Dashboard, projects and project home

## Overview

The web app opened on a list of project cards, and a project was only a form. Now `/` is a dashboard with your work,
`/projects` finds and creates projects, and each project has a home with tabs. The tabs show simple read-only lists,
which [#35](https://github.com/Rajnish-J/ADLC/issues/35) to [#39](https://github.com/Rajnish-J/ADLC/issues/39) replace
with the full features.

- Spec: [#70](https://github.com/Rajnish-J/ADLC/issues/70), Web application
- Sub-issue: [#34](https://github.com/Rajnish-J/ADLC/issues/34)
- Branch: [`feat/dashboard-projects-project-home`](https://github.com/Rajnish-J/ADLC/tree/94581a8fca25666d1ecd6289abf04df8a1207f38)

## What was built

Commit `2111716`, plus the commit that adds these docs.

| Area                           | What                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| Dashboard, `/`                 | Your open stories (first 8), the 8 latest runs in your projects, and your first 6 projects                   |
| Projects, `/projects`          | Every project you can open, search over name, key and description, and a "New project" dialog for org admins |
| Project home, `/projects/:key` | Tabs for stories, workflow, agents, code, members, memory, activity and settings, each with its own address  |
| API                            | `GET /me/runs?limit=`: the latest runs in every active project the caller may see                            |
| Browser tests                  | Playwright, `npm run test:e2e`, and a `Browser` job in CI                                                    |

## How it fits together

```mermaid
flowchart LR
  D["/ dashboard"] --> S1[My stories] -->|GET /me/stories| API
  D --> S2[Recent runs] -->|GET /me/runs| API
  D --> S3[Projects] -->|GET /projects| API
  L["/projects"] -->|GET /projects| API
  L --> C[CreateProjectDialog] -->|POST /projects| API
  T["/projects/:key/tab"] --> O[openProject] -->|GET /projects/:key| API
  T --> F[ProjectFrame] --> R[lists.tsx]
```

- **A dashboard section fails alone.** `Section.tsx` gives each part its own skeleton and error card with "Retry".
  `unstable_rethrow` lets the redirect to `/login` through.
- **Project pages share two files.** `openProject.ts` loads the project and the person's rights, or shows the 404 page.
  `ProjectFrame.tsx` draws the header and tabs. To replace a tab, change its `page.tsx` and drop its list from
  `lists.tsx`.
- **`GET /me/runs` filters before it limits.** It takes the projects from `listProjects`, so both follow the same rule
  for what a person may see. It returns runs whoever started them.

## Decisions

| Decision                                              | Why                                                                                                                     |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| New `GET /me/runs` instead of one request per project | One query, and the web app gets the story's key and title with it. Chosen by the author                                 |
| `/` is the dashboard and `/projects` the list         | Two pages with one job each. Chosen by the author                                                                       |
| Light read-only lists in the tabs                     | Useful now, without building #35 to #39 early. Chosen by the author                                                     |
| Playwright with a CI job                              | [#45](https://github.com/Rajnish-J/ADLC/issues/45) can extend it. Chosen by the author                                  |
| Search in the browser                                 | `GET /projects` already returns every project at once                                                                   |
| Activity is hidden from developers and viewers        | It reads the audit log, which needs `audit.view`. Opening the address says so                                           |
| Browser tests run the services in dev mode            | Signing in as a seeded user is refused in production ([ADR 0006](../../adr/0006-identity-linking-and-session-model.md)) |

Changes to earlier behaviour, all approved: `/` shows the dashboard instead of the project list; the sidebar and phone
dock have a Dashboard entry, and Projects leads to `/projects`; the name and description form of a project moved from
`/projects/:key` to `/projects/:key/settings`.

## Files changed

| Path                                                                        | Content                                                                                |
| --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| `v2/apps/web/src/app/(app)/`                                                | Dashboard page and its sections                                                        |
| `v2/apps/web/src/app/(app)/projects/`                                       | List, search and create dialog                                                         |
| `v2/apps/web/src/app/(app)/projects/[key]/`                                 | One page per tab, `openProject.ts`, `ProjectFrame.tsx`, `ProjectTabs.tsx`, `lists.tsx` |
| `v2/apps/web/src/components/`                                               | `RouteTabs`, `RowList`, an `actions` slot in `Page`, the navigation                    |
| `v2/apps/web/src/lib/format.ts`                                             | Words and times as text                                                                |
| `v2/apps/api/src/runs/`, `v2/packages/contracts/src/runs.ts`                | `GET /me/runs` and its schemas                                                         |
| `v2/e2e/`, `v2/playwright.config.ts`, `.github/workflows/ci.yml`            | Browser test and its CI job                                                            |
| `v2/package.json`, `v2/package-lock.json`, `v2/tsconfig.json`, ignore files | Playwright                                                                             |

## Run it

Set up `v2/.env` and the database with the [install guide](../../INSTALL.md), then from `v2/`:

```sh
npm run dev:api
npm run dev:web
```

Open `http://localhost:3000` and pick Asha Admin, the only seeded user who may create projects. There are no new
environment variables and no migration.

For the browser test, once:

```sh
npx playwright install chromium
```

Then `npm run test:e2e`. It uses servers that already run on ports 3000 and 4000, or starts them. **It creates a project
in the database of `v2/.env` on every run**, and projects can only be archived, not deleted. Point `DATABASE_URL` at
another migrated and seeded database to keep yours clean.

## Traceability

| #   | Source | Criterion                                                 | Implementation                                                      | Test or proof                                                                                                        | Status |
| --- | ------ | --------------------------------------------------------- | ------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | #34    | Dashboard shows my stories, recent runs and project cards | `(app)/page.tsx`, `listMyRuns`                                      | `dashboard.test.ts`, `runs.db.test.ts`, `projects.spec.ts`                                                           | Done   |
| 2   | #34    | Projects list with search and create dialog               | `projects/page.tsx`, `ProjectSearch.tsx`, `CreateProjectDialog.tsx` | `projects.test.ts`, `projects.spec.ts`                                                                               | Done   |
| 3   | #34    | Project home with the eight tabs                          | `projects/[key]/`                                                   | `project.test.ts`; `projects.spec.ts` opens every tab                                                                | Done   |
| 4   | #34    | Empty, loading and error states                           | `EmptyState`, skeletons, `SectionError.tsx`, `(app)/error.tsx`      | `dashboard.test.ts`, `projects.test.ts` and `project.test.ts` for each state | Done   |
| 5   | #34    | E2E smoke covers create project and open it               | `e2e/projects.spec.ts`                                              | Passes locally; the CI job first runs on the pull request                                                            | Done   |
| 6   | #70    | Sign in with Google and GitHub from the browser           | `server/auth/`                                                      | Stubbed providers only, never real credentials                                                                       | Open   |
| 7   | #70    | Core journey: project, story, run, approve                | Project part only                                                   | Needs #35 and #38                                                                                                    | Open   |
| 8   | #70    | Controls are permission-gated                             | Create button, project form, Activity tab                           | `ProjectView.test.ts`, `project.test.ts`, browser check as a developer; more controls come with #35 to #39           | Open   |

## Test report

| Command (in `v2/` unless noted) | Result |
| --- | --- |
| `npm ci --dry-run` | pass, the lock file is in step |
| `npm run lint`, `npm run typecheck`, `npm run build` | pass |
| `npm test` | 968 passed, 66 files (926 before) |
| `npm run test:db`, as two shards | 476 passed, 37 files (475 before) |
| `npm run test:e2e` | 1 passed |
| `npm run db:migrate` and `db:seed`, twice | pass |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:lint`, `npm run docs:api:check` | pass |
| `ruff check .`, `ruff format --check .`, `mypy` in `services/orchestrator` | pass |
| `pytest` in `services/orchestrator` | not run locally: a Windows Application Control policy blocks it. No Python changed; CI runs it |

**Intermittent database tests.** Before any change, one full run failed on a hook timeout in `contracts.db.test.ts` and a
test timeout in `memory/routes.db.test.ts`, and another on the clock margin described below. The two full runs with this
work passed.

New and changed tests:

| File                                     | Proves                                                                                               |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `runs.db.test.ts` (one new test)         | `/me/runs` order, limit and story, without runs of hidden, archived or other organizations' projects |
| `dashboard.test.ts`                      | Stories and runs, filled and empty; a section that loads or fails; the page error      |
| `projects.test.ts`                       | What the search matches, the clear button, and the closed dialog                                     |
| `project.test.ts`                        | All tabs, who sees Activity, and each list filled and empty                                          |
| `format.test.ts`                         | Words and times                                                                                      |
| `AppShell.test.ts` (changed, approved)   | Dashboard is current on `/` only, Projects on `/projects` and below                                  |
| `ProjectView.test.ts` (moved, unchanged) | Who gets the project form                                                                            |
| `e2e/projects.spec.ts`                   | Sign in, create a project with a taken key and then a free one, find it, open every tab              |

The pages were also checked in Chromium at 1280 and 390px, as an org admin and as a developer.

## Known limitations and follow-ups

- Stories and runs link to their project, because they have no page of their own until #35 and #38.
- The dashboard does not refresh by itself. Live events reach the web app with #35.
- `GET /me/runs` returns whole runs, with their workflow snapshot. A smaller shape may be worth it if the list grows.
- Memory, agents and members show everything at once, and Activity shows the latest 50 changes. Paging comes with
  #36 and #37.
- `signIn.db.test.ts` gives an expired invitation a margin of one second, so it can fail when the clocks of the test
  and the database differ. It failed once in this work, before any change to the code.
