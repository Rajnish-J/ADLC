# Install ADLC v2

This sets up a development copy of v2 on your machine: the TypeScript workspace, the Python orchestrator and the
connection to a hosted Postgres. To run the services once it is set up, see [USAGE](USAGE.md). To run v2 anywhere else, see
[DEPLOYMENT](DEPLOYMENT.md).

## Prerequisites

| Tool | Version | Used for |
| --- | --- | --- |
| Node.js | 24 (`v2/.nvmrc`); 22.13 or later also satisfies `engines` | The API, the web app, the extension and every script |
| npm | the one bundled with Node | Workspaces and scripts |
| A hosted Postgres with pgvector, such as [Neon](https://neon.com) | 16 or later | The development database; you need its URL |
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

`npm install` covers every TypeScript workspace: `packages/core`, `packages/contracts`, `packages/code`, `apps/api`,
`apps/web` and `apps/extension`. `uv sync` creates `services/orchestrator/.venv` from `uv.lock`.

## 3. Create your settings file

```bash
cp .env.example .env
```

`v2/.env` is git-ignored. Set `DATABASE_URL` to your database. The other defaults in
`.env.example` work for local development as they are:

| Group | Variables | Needed for |
| --- | --- | --- |
| Database | `DATABASE_URL`. The `POSTGRES_*` variables are only for the Docker fallback | The API and the orchestrator (required) |
| Orchestrator | `ORCHESTRATOR_TOKEN`, `ORCHESTRATOR_URL` | The API and the orchestrator (the token is required) |
| Service URLs | `API_URL`, `WEB_URL` | Links between the services |
| Reverse proxy | `TRUSTED_PROXIES` | Only behind a proxy: see [DEPLOYMENT](DEPLOYMENT.md#reverse-proxy) (optional) |
| Sign-in | `NODE_ENV`, `AUTH_MODE`, `AUTH_SESSION_SECRET`, `AUTH_SIGNING_KEY`, `AUTH_JWKS` | Signing in to the web app: see [below](#sign-in) |
| Sign-in providers | `GOOGLE_CLIENT_*`, `GITHUB_CLIENT_*` | Signing in with Google or GitHub, and linking one to the other (optional with `AUTH_MODE=dev`). The API reads both too. See [Google and GitHub](#google-and-github) |
| AI | `AI_BASE_URL`, `AI_API_KEY`, `AI_CHAT_MODEL`, `AI_EMBEDDING_MODEL`, `AI_CONTEXT_WINDOW` | Chat, quality gates, and search by meaning in the memory and, where a project allows it, in its code, with any OpenAI-compatible provider. Organization admins can add more in the web app (optional) |
| More AI providers | `AI_ALLOW_PRIVATE_ADDRESSES` | `true` lets organization admins add a provider on a private network, such as a model server of your own (optional) |
| Quality gates | `GATE_POLICY_FILE` | Other evaluators or thresholds than the defaults, or the checks of the [rules](adr/0013-quality-measures-and-policies.md#what-the-security-checks-look-at) (optional) |
| Vault | `REPO_CREDENTIAL_KEY` | Encrypting stored repository tokens, the keys of AI providers and of web search, the credentials of MCP servers, and the stored values of variables. Without it, none can be saved (optional) |
| GitHub App | `GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`, `GITHUB_WEBHOOK_SECRET` | Reading repositories through the app, which [cannot be connected yet](adr/0009-github-integration.md#not-built-yet), and syncing on a push (optional) |

Use the direct host of the database, not a connection pooler. On Neon, that is the host without `-pooler`. The
orchestrator holds session locks to know which runs are alive, and a transaction pooler breaks them. Never commit the URL.

How the values are read:

- Every service gets its settings through `v2/scripts/with-env.mjs`, and variables already set in your shell win.
- A missing required value stops the service with a message that names it.
- An optional feature with none of its variables set is off. A feature that is only partly set stops the service.
- An empty value counts as not set.

[ADR 0005](adr/0005-environment-loading.md) has the full rules.

### Sign-in

The services start with the defaults, but nobody can sign in to the web app until three values in `v2/.env` are filled in:

1. Run `node scripts/auth-keys.mjs`, and put the two lines it prints in place of the empty `AUTH_SIGNING_KEY` and
   `AUTH_JWKS`.
2. Set `AUTH_SESSION_SECRET` to the output of `openssl rand -base64 32`.

`AUTH_MODE=dev`, the default in `.env.example`, then lets you pick a user of the demo data, without Google or GitHub. It
only starts on your own computer.

### Google and GitHub

With `AUTH_MODE=oauth`, people sign in with Google, GitHub or both. Each address starts with your `WEB_URL`, such as
`http://localhost:3000`.

**GitHub** needs a GitHub App, not an OAuth App. Create it at GitHub under **Settings → Developer settings → GitHub Apps**:

1. Add two callback URLs: `<WEB_URL>/api/auth/github/callback` and `<WEB_URL>/api/auth/github/connect/callback`. The first is
   for signing in, the second for linking GitHub to an account.
2. Keep **Expire user authorization tokens** switched on. Without it people can sign in, but not commit.
3. Under **Account permissions**, set **Email addresses** to read-only.
4. Under **Repository permissions**, set **Contents** and **Pull requests** to read and write.
5. Create a client secret. Put it in `GITHUB_CLIENT_SECRET`, and the client ID in `GITHUB_CLIENT_ID`.
6. Set `REPO_CREDENTIAL_KEY` to the output of `openssl rand -base64 32`, or nobody can commit.
7. Install the app on the repositories that people work on.

**Google** needs an OAuth client with two redirect URIs: `<WEB_URL>/api/auth/google/callback` and
`<WEB_URL>/api/auth/google/connect/callback`. Its values go in `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`.

Restart the API and the web app after a change. VS Code offers **Continue with GitHub** only when the GitHub values are set
and `AUTH_MODE` is `oauth`. With `AUTH_MODE=dev`, GitHub can still be linked on the page **Account**.

Without a GitHub App, a person can commit with a GitHub access token of their own: see
[USAGE](USAGE.md#connect-github).

## 4. Fill the database

```bash
npm run db:migrate   # applies every migration in apps/api/migrations
npm run db:seed      # adds the demo organization, users, project, board, agents and workflows
```

Both are safe to run again.

Docker is not part of the setup. `v2/docker-compose.yml`, with `npm run db:up` and `npm run db:down`, is an optional
fallback for a local Postgres. Use it only when the project owner has agreed.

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
| A service exits with `Invalid environment:` | A required variable is missing, or an optional feature is only partly set. The message lists every problem. Fix `.env` or your shell variables. |
| `db:migrate` cannot connect | `DATABASE_URL` in `.env` is wrong, or the host cannot be reached. Check the URL, including `sslmode=require`, and your network. |
| `dev:orchestrator` says `uv: command not found` | Install [uv](https://docs.astral.sh/uv/) and run `uv sync` in `v2/services/orchestrator`. |
| On Windows, `dev:orchestrator` says `no pq wrapper available` and `An Application Control policy has blocked this file` | Smart App Control blocks the PostgreSQL client library of the database driver. Use the one of an installed PostgreSQL, see [Smoke test](SMOKE_TEST.md#when-it-fails). |
| Type errors about `@adlc/contracts` or `@adlc/core` | The shared packages are not built. Root scripts build them first; on their own, run `npm run build:packages`. |
