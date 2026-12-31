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
needs an idle timeout above 15 seconds. Run one API instance: live events do not cross to another one yet, and each
instance would count the [request limits](#request-limits) on its own.

## Request limits

The API limits how often it can be called. A refused request gets `429` with the code `rate_limited`, and `Retry-After`
says how many seconds to wait. The web app passes both on.

| Limit | Counted per | Calls | For |
| --- | --- | --- | --- |
| `chat` | Person | 30 in 10 minutes | Messages to an assistant, and answers to its approval cards |
| `sync` | Person | 10 in 10 minutes | Linking and syncing a repository |
| `git` | Person | 60 in 10 minutes | Branches, commits, connecting GitHub, and the catalog sync of the extension |
| `runs` | Person | 30 in 10 minutes | Starting a run, and trying again from a step |
| `evidence` | Person | 60 in a minute | Batches of what a run did, up to 2 MB each |
| `testRuns` | Person | 60 in 10 minutes | Reports of test runs, up to 2 MB each. A failed one is diagnosed |
| `diagnosis` | Person | 30 in 10 minutes | Starting a debug session, diagnosing again, and having a summary of a run written by AI |
| `memory` | Person | 60 in a minute | Searching, adding and changing memory, and looking for failures with a like meaning |
| `context` | Person | 60 in a minute | Searching the code, and making context packages |
| All routes | Person | 600 in a minute | Everything under `/api/v1`, on top of the limits above |
| Failures | Address | 30 in a minute | Requests to `/api/v1` with a missing or wrong token, and webhooks with a wrong signature |

- All calls of a limit can come at once. They are then given back one by one: after 30 chat messages, one every 20 seconds.
- Several tokens or sessions of one person count together.
- An address over its limit is refused even with a good access token, until it gets a call back. Requests that come
  through the web app are not affected, and correctly signed webhooks are never counted.
- An IPv6 address counts together with the rest of its /64 network.
- The counts are in memory, so a restart sets them back. The numbers are in
  [`rateLimit.ts`](../v2/apps/api/src/rateLimit.ts).

They are not a budget. Set a spending limit at the AI provider too.

## Reverse proxy

A production deployment needs a reverse proxy in front of the web app and the API, for TLS and for what the API cannot do
itself. It has to:

- **Limit how often an address can call the web app**, sign-in (`/api/auth/`) most of all. Nothing else limits it: the
  web app asks Google or GitHub before it asks the API. Answer `429` with `Retry-After`.
- **Pass on the address of the client.** Set `X-Forwarded-For` to the address that opened the connection to the proxy.
  Replace what the client sent, and do not add to it.
- **Pass only `/api/v1/` and `/webhooks/github` to the API.** `/internal/`, `/health` and `/healthz` stay private. The web
  app calls the API directly at `API_URL`, not through the proxy.
- **Accept bodies of 8 MiB**, for the catalog sync of the extension.
- **Not buffer answers**, because live events and chat are streams, and wait more than 15 seconds for the next part.

Then set `TRUSTED_PROXIES` for the API to the address of the proxy, or to a range such as `10.0.0.0/16`. List only proxies:
whoever is on the list can claim any address. Without the setting, the API ignores `X-Forwarded-For` and every client seems
to have the address of the proxy. One client with bad tokens could then block the VS Code extension and the webhooks for
everyone.

An example for nginx, with `adlc.example.com` for the web app and `api.adlc.example.com` for the API. It has not been run in
production, so check it with `nginx -t` and adapt the numbers:

```nginx
# Inside http { }. Add listen 443 ssl and the certificates to both servers.
limit_req_status 429;
limit_req_zone $binary_remote_addr zone=sign_in:10m rate=30r/m;
limit_req_zone $binary_remote_addr zone=web:10m rate=20r/s;

client_max_body_size 8m;
proxy_http_version 1.1;
proxy_buffering off;
proxy_read_timeout 60s;
proxy_set_header Host $host;
# Replaces what the client sent. $proxy_add_x_forwarded_for would keep it.
proxy_set_header X-Forwarded-For $remote_addr;

server {
  server_name adlc.example.com;
  # nginx does not add Retry-After by itself.
  error_page 429 = @too_many;

  location / {
    limit_req zone=web burst=200 nodelay;
    proxy_pass http://127.0.0.1:3000;
  }
  location /_next/static/ {
    proxy_pass http://127.0.0.1:3000;
  }
  location /api/auth/ {
    limit_req zone=sign_in burst=20 nodelay;
    proxy_pass http://127.0.0.1:3000;
  }
  location @too_many {
    default_type application/json;
    add_header Retry-After 2 always;
    return 429 '{"error":"rate_limited","message":"Too many requests. Try again in 2 seconds."}';
  }
}

server {
  server_name api.adlc.example.com;

  location /api/v1/ {
    proxy_pass http://127.0.0.1:4000;
  }
  location = /webhooks/github {
    proxy_pass http://127.0.0.1:4000;
  }
  location / {
    return 404;
  }
}
```

Here the proxy runs on the same computer as the API, so `TRUSTED_PROXIES=127.0.0.1`. The web app then also counts as a
proxy, which does no harm: it does not send `X-Forwarded-For`. With a load balancer in front of nginx, `$remote_addr` is
the load balancer. Set up `set_real_ip_from` and `real_ip_header` first, or everyone shares one limit.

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
- Set `TRUSTED_PROXIES` for the API when it is behind a [reverse proxy](#reverse-proxy).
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

Every workflow pins its actions to a full commit, with the version in a comment, because a tag can be moved.
`.github/dependabot.yml` has Dependabot propose a weekly pull request that moves the commits and the comments together.
`v2/tests/workflows.test.ts` fails on an action that is named by tag.

## Open before production

- **First organization:** nothing but the demo seed creates an organization, its first admin, or the built-in agents. A new
  project does get its starting workflows, but they need those agents. Sign-up needs an organization with an allowed
  domain or an invitation, so a new database has to be prepared by hand until there is a command for it.
- **Hosting target:** open until the multi-cloud decision on the [map](wayfinder/map.md) is made. The services stay
  vendor-neutral either way.
- **Container images** for the API and the web app, and a release pipeline.
- **Security hardening:** the [security review](SECURITY_REVIEW.md#open-findings) has no open findings. Set up the
  [reverse proxy](#reverse-proxy), which is the only limit on sign-in.
- **Extension distribution:** CI does not build the VSIX yet, and marketplace publishing is out of scope of
  [#72](https://github.com/Rajnish-J/ADLC/issues/72).
