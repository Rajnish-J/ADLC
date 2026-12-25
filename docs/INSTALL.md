# Install ADLC v2

This sets up a development copy of v2 on your machine: the TypeScript workspace, the Python orchestrator and a local
Postgres. To run the services once it is set up, see [USAGE](USAGE.md). To run v2 anywhere else, see
[DEPLOYMENT](DEPLOYMENT.md).

## Prerequisites

| Tool | Version | Used for |
| --- | --- | --- |
| Node.js | 24 (`v2/.nvmrc`); 22.13 or later also satisfies `engines` | The API, the web app, the extension and every script |
| npm | the one bundled with Node | Workspaces and scripts |
| Docker with Compose | any recent version | The local Postgres 16 + pgvector database |
| [uv](https://docs.astral.sh/uv/) | any recent version | The Python 3.12 orchestrator; uv installs Python 3.12 itself if needed |
| Git | any recent version | |

Windows, macOS and Linux all work. The repository forces LF line endings (`.gitattributes`), so a Windows checkout
matches a Unix one.

## 1. Get the code

```bash
git clone https://github.com/Rajnish-J/ADLC.git
cd ADLC
git checkout develop
```

`develop` is where v2 work lands. `main` takes releases.

## 2. Install the dependencies

```bash
cd v2
npm install

cd services/orchestrator
uv sync
cd ../..
```

`npm install` covers every TypeScript workspace: `packages/core`, `packages/contracts`, `apps/api`, `apps/web` and
`apps/extension`. `uv sync` creates `services/orchestrator/.venv` from `uv.lock`.

## 3. Create your settings file

```bash
cp .env.example .env
```

`v2/.env` is git-ignored. The defaults in `.env.example` work for local development as they are:

| Group | Variables | Needed for |
| --- | --- | --- |
| Database | `DATABASE_URL`, plus `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `POSTGRES_PORT` for Docker Compose | The API and the orchestrator (required) |
| Orchestrator | `ORCHESTRATOR_TOKEN`, `ORCHESTRATOR_URL` | The API and the orchestrator (the token is required) |
| Service URLs | `API_URL`, `WEB_URL` | Links between the services |
| Auth | `AUTH_MODE`, `AUTH_SESSION_SECRET`, `GOOGLE_CLIENT_*`, `GITHUB_CLIENT_*` | Sign-in (optional until the auth spec lands) |
| AI | `AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL`, `AI_EMBEDDING_MODEL`, `AI_CONTEXT_WINDOW` | Any OpenAI-compatible provider (optional) |
| Repo vault | `REPO_CREDENTIAL_KEY` | Encrypting stored repository tokens (optional) |
| GitHub App | `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY` | Reading the repositories of owners who install the app (optional) |

How the values are read:

- Every service gets its settings through `v2/scripts/with-env.mjs`, and variables already set in your shell win.
- A missing required value stops the service with a message that names it.
- An optional feature with none of its variables set is off. A feature that is only partly set stops the service.
- An empty value counts as not set.

[ADR 0005](adr/0005-environment-loading.md) has the full rules.

## 4. Start and fill the database

```bash
npm run db:up        # starts Postgres in Docker and waits until it is ready
npm run db:migrate   # applies every migration in apps/api/migrations
npm run db:seed      # adds the demo organization, users, project, board, agents and workflows
```

All three are safe to run again. `npm run db:down` stops the database and keeps its data in the `pgdata` Docker volume.

## 5. Check that it works

```bash
npm run typecheck
npm test
```

Then start the API with `npm run dev:api` and open `http://127.0.0.1:4000/health`. It should return
`{"status":"ok","service":"adlc-api"}`. [USAGE](USAGE.md) covers the other services.

## Troubleshooting

| Symptom | Cause and fix |
| --- | --- |
| `db:up` fails because port 5432 is in use | Another Postgres is running. Change both `POSTGRES_PORT` and the port in `DATABASE_URL` in `.env`, then run `npm run db:up` again. |
| A service exits with `Invalid environment:` | A required variable is missing, or an optional feature is only partly set. The message lists every problem. Fix `.env` or your shell variables. |
| `db:migrate` cannot connect | The database is not running or not ready yet. Run `npm run db:up`, which waits for the health check. |
| `dev:orchestrator` says `uv: command not found` | Install [uv](https://docs.astral.sh/uv/) and run `uv sync` in `v2/services/orchestrator`. |
| Type errors about `@adlc/contracts` or `@adlc/core` | The shared packages are not built. Root scripts build them first; on their own, run `npm run build:packages`. |
