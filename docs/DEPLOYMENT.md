# Deploy ADLC v2

v2 has no production deployment yet. This page covers what any deployment needs today: build outputs, configuration,
the database, migrations, and the CI that guards every change. It also lists what is still open. Local setup is in
[INSTALL](INSTALL.md).

The platform is cloud-agnostic, so nothing here depends on one hosting vendor. Each piece is a plain Node or Python
process, plus Postgres.

## What runs

| Component | Build | Start | Listens on today |
| --- | --- | --- | --- |
| API gateway (`apps/api`) | `npm run build -w @adlc/api` → `apps/api/dist/` | `npm run start -w @adlc/api` (`node dist/server.js`) | `127.0.0.1:4000` |
| Web app (`apps/web`) | `npm run build -w @adlc/web` → `apps/web/.next/` | `npm run start -w @adlc/web` (`next start`) | port 3000 |
| Orchestrator (`services/orchestrator`) | `uv sync --locked --no-dev` | `uv run python -m app` | `127.0.0.1:4100` |
| VS Code extension (`apps/extension`) | `npm run package:extension` → `adlc-extension-<version>.vsix` | Installed in VS Code from the file | n/a |
| Database | n/a | Postgres 16 with pgvector 0.8 available | your choice |

`npm run build` from `v2/` builds every TypeScript workspace, including the shared `core` and `contracts` packages that
the apps import.

The API and the orchestrator listen on `127.0.0.1` by default, on fixed ports. In a container, start them with
`--host 0.0.0.0`: `node dist/server.js --host 0.0.0.0` and `python -m app --host 0.0.0.0`. The orchestrator has a
[`Dockerfile`](../v2/services/orchestrator/Dockerfile) that does this. The API and the web app have none yet.

`GET /healthz` at the API is for load balancers and monitors. It answers 503 when the database cannot be reached. When only
the orchestrator is down it answers 200 with the status `degraded`, because the rest of the API still works.

`GET /api/v1/events` stays open for as long as a client listens. A reverse proxy in front of it must not buffer it, and
needs an idle timeout above 15 seconds. Run one API instance: live events do not cross to another one yet.

## Configuration

In production, set every variable in the real environment of each process. `v2/.env` and `scripts/with-env.mjs` are
for development only. The rules are the same everywhere ([ADR 0005](adr/0005-environment-loading.md)):

- `DATABASE_URL` and `ORCHESTRATOR_TOKEN` are required by the API and the orchestrator. The service refuses to start
  without them.
- Sign-in with `AUTH_MODE=oauth`, the default, is required too: `AUTH_SESSION_SECRET` and `AUTH_SIGNING_KEY` for the web
  app, and `AUTH_JWKS` for the API. Without them the service refuses to start.
- Optional features (Google and GitHub sign-in, AI, repo vault) are off when none of their variables are set. A partly
  configured feature stops the service.
- Errors name the variable, never its value.

`v2/.env.example` lists every variable with a comment. For production:

- Set `NODE_ENV=production` for the API and the orchestrator. They then refuse to start with an `ORCHESTRATOR_TOKEN`
  shorter than 32 characters.
- Generate `ORCHESTRATOR_TOKEN` with `openssl rand -base64 32`. Only the API and the orchestrator get it. Keep the
  orchestrator's port off the public network: the token is all that protects it.
- Generate `AUTH_SESSION_SECRET` and `REPO_CREDENTIAL_KEY` with `openssl rand -base64 32`. Keep them in your platform's
  secret store, not in files.
- Print the signing keys with `node scripts/auth-keys.mjs`. `AUTH_SIGNING_KEY` goes to the web app only, and `AUTH_JWKS`
  to the API only. [ADR 0006](adr/0006-identity-linking-and-session-model.md) has the steps to replace them.
- Set at least one pair of `GOOGLE_CLIENT_*` or `GITHUB_CLIENT_*`, or nobody can sign in.
- Keep `GITHUB_APP_PRIVATE_KEY` in the secret store too. The API host needs `git`, to copy repositories.
- Never set `AUTH_MODE=dev`. It is for local development only, and the services refuse to start with it unless `NODE_ENV` is
  `development` or `test` and `WEB_URL` is on the same computer.

## Database and migrations

- Postgres 16 or later, reached on its direct host and not through a transaction pooler (the orchestrator holds session
  locks), with the pgvector extension installed on the server. Migration `0005` runs `CREATE EXTENSION vector`
  for the memory and embeddings tables, so the database user needs the right to create it, or an administrator creates
  it beforehand. The CI image (`pgvector/pgvector:0.8.0-pg16`) includes pgvector. The migrations create the
  `orchestrator` schema themselves.
- Apply migrations before a new API version starts: `npm run db:migrate -w @adlc/api` with `DATABASE_URL` set. It is
  safe to run again and applies only what is missing.
- Do not run `db:seed` in production. It creates demo users and a demo project. It is also the only thing that creates an
  organization and the built-in agents: see [below](#open-before-production).
- Back up the database before each migration. Migrations go forward only.

## Continuous integration

[`ci.yml`](../.github/workflows/ci.yml) runs on every pull request whatever it changes, and on pushes to `main` that
change `v2/`, the docs or the workflow itself. It has four jobs:

| Job | Steps |
| --- | --- |
| **JavaScript** | `npm ci`, lint, type-check, test, build; migrate and seed twice against Postgres 16 + pgvector; database tests; a check that every schema change has a migration |
| **Browser** | Playwright against the web app, the API and the orchestrator, with a fake AI provider |
| **Python** | `uv sync --locked`, ruff, ruff format, mypy and pytest for the orchestrator |
| **Docs** | markdownlint over the v2 docs, a check that [`docs/api/contracts.md`](api/contracts.md) matches the contracts, and an offline link check |

[`security.yml`](../.github/workflows/security.yml) runs on every pull request whatever it changes, on pushes to `main`,
and every week, because new advisories appear for packages that did not change. GitHub starts the weekly run only from
the default branch. It has two jobs:

| Job | Steps |
| --- | --- |
| **Dependency audit** | `npm audit` fails on high and critical advisories; `uv audit` fails on any known vulnerability |
| **Secret scan** | gitleaks over the whole history, with the exact values it may ignore in [`.gitleaks.toml`](../.gitleaks.toml) |

A new advisory can fail a pull request that has nothing to do with it. Update the package, or override it in
`v2/package.json`. If there is no fix, record the risk in the [security review](SECURITY_REVIEW.md).

[`vendor-names.yml`](../.github/workflows/vendor-names.yml) also runs on every pull request and on pushes to `main`. Its one
job, **Vendor names**, fails when a file outside the [removal note](removed-in-v2.md#checking-for-leftovers) names the cloud
vendor of v1.

### Branch protection

A ruleset protects `develop` and `main`. It is under **Settings → Rules → Rulesets**, and its content is kept in
[`.github/rulesets/develop-and-main.json`](../.github/rulesets/develop-and-main.json). It:

- requires a pull request before merging, without an approval, because nobody can approve their own pull request;
- requires the status checks `JavaScript`, `Browser`, `Python`, `Docs`, `Dependency audit`, `Secret scan` and
  `Vendor names`, and accepts them only from GitHub Actions;
- blocks force pushes and deletions.

Nobody can bypass it, administrators included. A branch does not have to be up to date with its base to be merged.

GitHub does not read the file: a change to it has to be applied by an owner of the repository. Find the id with the first
command and use it in the second:

```bash
gh api repos/Rajnish-J/ADLC/rulesets --jq '.[] | "\(.id) \(.name)"'
gh api -X PUT repos/Rajnish-J/ADLC/rulesets/<id> --input .github/rulesets/develop-and-main.json
```

A required check has to start on every pull request, or it stays pending and blocks the merge. So a workflow with a
required job must not filter `pull_request` by path or branch. `v2/tests/branch-ruleset.test.ts` checks this. To rename a
required job, change its name in the workflow, the file and the test, and apply the file just before the merge.

If a check blocks an urgent merge and cannot be fixed, set the ruleset to **Disabled**, merge, and set it back to
**Active** at once.

### Dependabot

Dependabot alerts and security updates are on, under **Settings → Advanced Security**. For a known vulnerability that has
a fix, Dependabot opens a pull request to `develop`, the default branch. It needs the same checks as any other.

## Open before production

- **First organization:** nothing but the demo seed creates an organization, its first admin, or the built-in agents. A new
  project does get its starting workflows, but they need those agents. Sign-up needs an organization with an allowed
  domain or an invitation, so a new database has to be prepared by hand until there is a command for it.
- **Hosting target:** open until the multi-cloud decision on the [map](wayfinder/map.md) is made. The services stay
  vendor-neutral either way.
- **Container images** for the API and the web app, and a release pipeline.
- **Security hardening** that is still open: see the [security review](SECURITY_REVIEW.md#open-findings).
- **Extension distribution:** CI does not build the VSIX yet, and marketplace publishing is out of scope of
  [#72](https://github.com/Rajnish-J/ADLC/issues/72).
