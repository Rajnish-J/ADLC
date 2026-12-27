# Security review

## Overview

v2 was reviewed before launch: sign-in and sessions, stored tokens, and what the VS Code extension listens on. Eight gaps
were fixed, seven smaller ones became issues, and CI now looks for vulnerable packages and leaked secrets.

- Sub-issue: [#46 Security review](https://github.com/Rajnish-J/ADLC/issues/46)
- Parent spec: [#73 Launch, security and Azure removal](https://github.com/Rajnish-J/ADLC/issues/73)
- Branch: `feat/security-review`, pull request [#139](https://github.com/Rajnish-J/ADLC/pull/139)
- The results: [Security review](../../SECURITY_REVIEW.md). The reasoning: [Threat model](../../THREAT_MODEL.md)

This page says how the changes were made and tested. The findings themselves are in the review.

## What was built

### #46 Security review

Commit `ebfa1f5`.

- **Role changes end sessions.** `setOrgRole` revokes all sessions of the person in the same transaction. Giving someone
  the role they already have changes nothing. Access tokens stay, because roles are read from the database.
- **"Connect GitHub" belongs to one session.** The flow cookie holds the hash of the session that started the flow. Another
  session gets the existing answer `state_invalid`.
- **A strong token in production.** With `NODE_ENV=production`, the API and the orchestrator refuse to start with an
  `ORCHESTRATOR_TOKEN` shorter than 32 characters.
- **The orchestrator no longer describes its routes** at `/docs`, `/redoc` and `/openapi.json`.
- **More response headers** in the web app: `X-Content-Type-Options`, `Referrer-Policy` and `Strict-Transport-Security`.
  `X-Powered-By` is gone.
- **git gets no platform secrets** in its environment.
- **CI:** `security.yml` audits npm and Python packages and scans the whole history for secrets.
- **Documents:** the threat model and the review.

## Files changed

| Area | Files |
|---|---|
| API | `org/service.ts`, `repos/git.ts` |
| Web app | `next.config.ts`, `server/auth/flowCookie.ts`, `server/auth/githubConnect.ts` |
| Shared settings | `packages/core/src/env.ts` |
| Orchestrator | `app/config.py`, `app/main.py` |
| Packages | `package.json` (override), `package-lock.json` |
| CI | `.github/workflows/security.yml` (new), `.gitleaks.toml` (new) |
| Tests | `org.db.test.ts`, `git.test.ts`, `githubConnect.test.ts`, `nextConfig.test.ts` (new), `env-cases.json`, `test_security.py` |
| Docs | `THREAT_MODEL.md` (new), `SECURITY_REVIEW.md` (new), `DEPLOYMENT.md`, `USAGE.md`, `README.md`, `v2/.env.example` |

## Architecture and decisions

Decided by the author:

| Question | Decision |
|---|---|
| End sessions on a role change, or correct ADR 0006? | End them, and change the one assertion that expected 403 to 401 |
| Where to require a strong `ORCHESTRATOR_TOKEN`? | Only with `NODE_ENV=production`. The shared case "dev mode is refused in production" got a longer token |
| How to record what stays open, in a public repository? | One public issue for each finding, [#132](https://github.com/Rajnish-J/ADLC/issues/132) to [#138](https://github.com/Rajnish-J/ADLC/issues/138) |
| What does the audit block? | High and critical in npm, anything known in Python |

Choices made on the way:

- **The audit has a workflow of its own.** `ci.yml` starts only for some paths, but a secret can be in any file. It also
  runs every week, because advisories appear for packages that did not change.
- **`.gitleaks.toml` lists exact values, never paths.** With `paths`, gitleaks 8.30.1 skipped the whole file, with a real
  token in it. This was tried out.
- **The override is written under `monaco-editor`.** A top-level override installs the same version, but `npm ls` then
  reports it as invalid.
- **The override does not change what the browser gets.** Monaco has its own copy of DOMPurify, 3.4.17, inside its package.
  The built files hold only that one. See "Accepted risks" in the review.
- **The git test reads the names of the secrets from `.env.example`,** so a new secret cannot be forgotten.

## How to run and use it

From `v2/`:

```bash
npm audit --audit-level=high
(cd services/orchestrator && uv audit --locked)
```

From the root, with [gitleaks](https://github.com/gitleaks/gitleaks) installed: `gitleaks git --redact .`

- **A production deployment** needs `NODE_ENV=production` and `ORCHESTRATOR_TOKEN` from `openssl rand -base64 32`.
- **The secret scan fails:** revoke the secret first, then take it out. Add a value to `.gitleaks.toml` only when it never
  was a secret.
- **The audit fails:** update the package. If that is not possible, add an override in `v2/package.json`, or record the
  risk in the review.
- **Add an override** and npm may keep the version in `package-lock.json`. Check with `npm ls <package>`.

## Traceability

| # | Source | Criterion | Implementation | Test / proof | Status |
|---|---|---|---|---|---|
| 1 | #46 | Review OAuth state/PKCE, cookie flags, CSRF and session rotation | "What was checked" in the review; `githubConnect.ts`, `org/service.ts`, `next.config.ts` | `githubConnect.test.ts`, `org.db.test.ts`, `nextConfig.test.ts`, and the existing tests that the review names | Done |
| 2 | #46 | Review PAT hashing, repo token encryption and MCP loopback binding | "What was checked" in the review; no change was needed | `tokens.db.test.ts`, `cipher.test.ts`, `connections.db.test.ts`, `mcp/server.test.ts` | Done |
| 3 | #46 | Dependency audit and secret scanning in CI | `security.yml`, `.gitleaks.toml` | `Dependency audit` and `Secret scan` pass in [run 52084639473](https://github.com/Rajnish-J/ADLC/actions/runs/52084639473) | Done |
| 4 | #46 | Threat model documented for web, API, orchestrator and extension | `docs/THREAT_MODEL.md` | `Docs` job: markdownlint and links | Done |
| 5 | #46 | Findings fixed or ticketed before cutover | "Fixed findings" and "Open findings" in the review | The tests above, `git.test.ts`, `env-cases.json`, `test_security.py`; issues #132 to #138 | Done |
| 6 | #73 | Security findings are fixed or ticketed | As 5 | As 5 | Done |

The last criterion of #73, the grep gate, belongs to [#48](https://github.com/Rajnish-J/ADLC/issues/48).

## Test report

In CI on 2026-12-27, for `ebfa1f5` ([run 52084639389](https://github.com/Rajnish-J/ADLC/actions/runs/52084639389) and
[run 52084639473](https://github.com/Rajnish-J/ADLC/actions/runs/52084639473)):

| Job | Result |
|---|---|
| JavaScript: lint, typecheck, unit tests, build, migrate and seed twice, database tests, migration check | pass: 1,628 unit tests and 1 skipped, 495 database tests |
| Browser | pass: 10 tests. One needed its second try, see below |
| Python: ruff, mypy, pytest | pass: 453 tests |
| Docs: markdownlint, API reference, links | pass |
| Dependency audit | pass: nothing high in npm, nothing known in 63 Python packages |
| Secret scan | pass: no leaks |

On Windows, against the hosted development database, on 2026-12-27:

| Command | Result |
|---|---|
| ESLint, Prettier, `tsc`, `npm run build` | pass |
| `npm test` | pass: 1,629 tests |
| `npm run test:db` | pass: 495 tests (157 s) |
| `npm run docs:lint`, `docs:api:check`, `rbac:check` | pass |
| `ruff check`, `ruff format --check`, `mypy` | pass |
| `pytest tests/test_config.py`, without the shared setup | pass: 19 tests. The rest runs only in CI: Windows blocks the database driver (`psycopg`) |
| `npm audit --audit-level=high`, `uv audit --locked` | pass. Eight low and moderate advisories in npm, in development tools |
| gitleaks over all 238 commits | pass |
| `next start`, asked with `curl` | the four headers on a page and on an API route; a POST from another site gets 403 |

New and changed tests:

- `org.db.test.ts`: a role change ends every session of that person and nobody else's; the same role again ends none. The
  existing role test now expects 401 for the session, and 403 for the access token.
- `githubConnect.test.ts`: another person, or the same one signed in again, cannot finish the flow, and the API is not
  called.
- `git.test.ts`: git passes on the proxy setting, and none of the secrets.
- `nextConfig.test.ts`: the headers of every page and route.
- `env-cases.json`: 31 characters are refused in production and 32 are taken, in TypeScript and in Python.
- `test_security.py`: the three pages that described the routes answer 404.

Without the fixes, the tests of `org`, `githubConnect` and `git` fail. This was tried out.

## Known limitations and follow-ups

- Open findings: [#132](https://github.com/Rajnish-J/ADLC/issues/132) to
  [#138](https://github.com/Rajnish-J/ADLC/issues/138). Look at #132 (rate limits) and #138 (branch protection) before
  the first production deployment.
- This was a review of the code, not a penetration test. Sign-in was not tried against the real Google and GitHub.
- The code editor was not opened by hand after the override. The `Browser` job edits a file in it.
- A deployment that does not set `NODE_ENV=production` can still start with a weak token.
- On a busy computer, or with a slow connection to the database, `events.db.test.ts` and `checkpoints.test.ts` of the
  extension can fail: their waits end after one second. Both pass alone.
- `code-chat.spec.ts:39` needed a second try in CI. It was flaky before this work: "No repository linked" can be on the
  page twice.
