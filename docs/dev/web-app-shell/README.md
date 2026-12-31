# Web app shell, sign-in pages and design system

## Overview

The web app had unstyled placeholder pages. It now has the frame every later screen sits in: navigation, a top bar, a
designed sign-in page, design tokens, themes and shared page states. It blocks the remaining web sub-issues
([#34](https://github.com/Rajnish-J/ADLC/issues/34) to [#39](https://github.com/Rajnish-J/ADLC/issues/39)).

- Spec: [#70](https://github.com/Rajnish-J/ADLC/issues/70), Web application
- Sub-issue: [#33](https://github.com/Rajnish-J/ADLC/issues/33), a prototype ticket, approved by the author
- Branch: [`feat/web-app-shell`](https://github.com/Rajnish-J/ADLC/tree/f9687f7668427ba337ba9b6280b7aef4ddb59128)
- UI standard: [design-system.md](../../design-system.md). Follow it when building later screens.

## What was built

Commit `cf8f564`, plus the commit that adds these docs.

| Area | What |
|---|---|
| Shell | Floating sidebar that collapses with Ctrl+B and is remembered in a cookie, a 56px top bar with breadcrumb and account menu, and a floating dock below 768px |
| Sign-in | Always dark. Google and GitHub buttons, a dev user picker in dev mode, one message per sign-in error |
| Pages | `/` lists your projects. Project, account and access token pages restyled. New `/settings/appearance` |
| Theme | Light, dark or system, and Ubuntu or Poppins, applied before the first paint and saved to the account with `PATCH /me` |
| Components | shadcn `base-nova` on Base UI, in `v2/apps/web/src/components/ui/` |

## How it fits together

```mermaid
flowchart LR
  L["(app)/layout.tsx"] -->|findMe| API[API /me]
  L --> S[SessionProvider] --> A[AccountAppearance] --> F[AppShell]
  F --> P[page.tsx]
  P -->|getMe or getFromApi| API
  P -->|no session| LOGIN[/login]
  A -->|PATCH /api/v1/me| API
```

- **The layout never redirects.** It draws the shell only for a signed-in person. Each page under `(app)` guards itself,
  because only the page knows where to return to. `guard.test.ts` fails when a page forgets.
- **Loading states use `Suspense` inside a page**, after `getMe` has answered. A `loading.tsx` would turn the sign-in
  redirect and the 404 into a 200.
- **Pages publish their breadcrumb** into the top bar, which knows nothing about any page.

## Decisions

| Decision | Why |
|---|---|
| Failed sign-ins redirect only requests that accept HTML | A browser gets `/login?error=<code>`; other clients and the existing tests get the same JSON and status |
| Tailwind 4 and shadcn, then the author's design standard | The first prototype reused the v1 look. The author replaced it with [the standard](../../design-system.md) |
| Own theme provider instead of `next-themes` | Required by the standard |
| Theme and font stored in `preferences` of `PATCH /me` | It already exists, so no API or schema change |
| No email and password form | The platform signs people in with Google and GitHub only ([ADR 0006](../../adr/0006-identity-linking-and-session-model.md)) |
| No notification bell, "What's new", workspace switcher or sidebar action buttons | Nothing backs them yet |

Changes to earlier behaviour, all approved: the failed sign-in redirect above; `/` now needs a session; "Sign out" on
the account page signs out instead of linking to `/login`; revoking a token asks in a dialog instead of a browser
prompt; saving a project reports success in a toast.

## Files changed

| Path | Content |
|---|---|
| `v2/apps/web/src/app/` | `(app)` route group with the moved pages, `globals.css`, root layout, sign-in page |
| `v2/apps/web/src/components/` | `shell/`, `theme/`, `ui/`, `Page`, `EmptyState`, `SettingsTabs`, `SessionProvider` |
| `v2/apps/web/src/server/auth/` | `findMe.ts`, `signInRedirect.ts`; `oauthFlow.ts` and `devSignIn.ts` use the redirect |
| `v2/apps/web/src/lib/`, `hooks/` | `appearance.ts`, `utils.ts`, `use-mobile.ts` |
| `v2/apps/web/` | `components.json`, `postcss.config.mjs`, `package.json` |
| `v2/vitest.config.ts`, `v2/package-lock.json` | The `@` import alias for tests; the new packages |
| `docs/` | `design-system.md`, the web row in `USAGE.md` |

## Run it

From `v2/`, with the database up and seeded and the auth settings in `v2/.env` ([install guide](../../INSTALL.md)):

```sh
npm run dev:api
npm run dev:web
```

Open `http://localhost:3000`. With `AUTH_MODE=dev` you pick a seeded user. With `oauth` you get the Google and GitHub
buttons. The build downloads the two fonts from Google once and serves them from the app. There are no new
environment variables.

## Traceability

| # | Source | Criterion | Implementation | Test or proof | Status |
|---|---|---|---|---|---|
| 1 | #33 | App Router with sidebar, top bar, responsive layout | `components/shell/` | `AppShell.test.ts`; browser check at 360, 768 and 1440px | Done |
| 2 | #33 | Sign-in page with both buttons, typed errors, dev picker | `app/login/`, `signInRedirect.ts` | `login/page.test.ts`, `signInRedirect.test.ts` | Done |
| 3 | #33 | Protected routes and a session provider | `(app)/layout.tsx`, `SessionProvider.tsx` | `guard.test.ts`; `/account` without a session answers 307 | Done |
| 4 | #33 | Tokens for color, spacing, typography, dark mode | `globals.css`, `theme/` | `globals.test.ts`, `appearance.test.ts` | Done |
| 5 | #33 | Prototype approved before feature pages | | The author approved it | Done |
| 6 | #33 | Lighthouse accessibility 90 or more | | 96 on access tokens, 100 on five other pages | Done |
| 7 | #70 | Shell is responsive and accessible | `components/shell/` | As 1 and 6 | Done |
| 8 | #70 | Sign in with Google and GitHub from the browser | `server/auth/`, `app/login/` | `google.test.ts`, `github.test.ts` with stubbed providers only | Open: not tried with real credentials |
| 9 | #70 | Core journey: project, story, run, approve | | Needs #35 and #38 | Open |
| 10 | #70 | Controls are permission-gated | `Can.tsx` on the project page | `ProjectView.test.ts`; more screens come with #34 to #39 | Open |

## Test report

| Command (in `v2/` unless noted) | Result |
|---|---|
| `npm ci` | pass |
| `npm run lint` | pass |
| `npm run typecheck` | pass |
| `npm test` | 926 passed, 62 files (880 before) |
| `npm run build` | pass |
| `npm run db:migrate` and `db:seed`, twice on an empty database | pass |
| `npm run test:db` | 475 passed; see the note below |
| `npm run db:generate -w @adlc/api` | no new migration |
| `npm run docs:lint`, `npm run docs:api:check` | pass |
| `uv run ruff check .`, `ruff format --check .`, `mypy` in `services/orchestrator` | pass |
| `uv run pytest` | not run locally: a Windows Application Control policy blocks it. No Python changed; CI runs it |

**Intermittent database tests.** In two of four runs on this machine, one or two tests failed, in
`chat.db.test.ts` (a 5 second timeout) and `events.db.test.ts` (event order under load). The last run passed all 475.
This branch changes nothing under `apps/api`, `packages` or `services`.

New tests:

| File | Proves |
|---|---|
| `signInRedirect.test.ts` | Browsers return to the sign-in page with a safe `returnTo`; other clients are untouched |
| `login/page.test.ts` | Both providers, dev picker only in dev mode, each error message, unknown codes ignored |
| `AppShell.test.ts` | Skip link, landmarks, current page, signed-in name |
| `ProjectCards.test.ts` | One card per project with its role, and the empty state |
| `guard.test.ts` | Every page under `(app)` asks who is signed in |
| `globals.test.ts` | Main text colors reach 4.5:1 in both themes |
| `appearance.test.ts` | The first paint uses the saved theme and font |

## Known limitations and follow-ups

- The soft red button the standard specifies is slightly low in contrast, which is why access tokens scores 96.
  `text-muted-foreground` on `bg-muted` is also below 4.5:1 with the standard's colors.
- Not checked: the dock's magnification and hide on scroll, the page error and empty states in a browser, the rollback
  when saving a theme fails, and real Google and GitHub sign-in.
- The projects list is the only loading skeleton.
- Stories, workflows, code, chat, agents, memory and activity show as "Soon" until #34 to #39.
- There is no favicon.
- The intermittent database tests above deserve a fix of their own.
