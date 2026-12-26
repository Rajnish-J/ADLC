# Project rules

## Database

- The development database is the hosted Postgres in `DATABASE_URL`, set in `v2/.env` (git-ignored). Use it for
  migrations, the seed, database tests and running the services.
- **Never use Docker or Docker Desktop without the user's explicit permission.** That includes `docker` commands,
  `npm run db:up` and `npm run db:down`. `v2/docker-compose.yml` is only a fallback.
- If the database cannot be reached, or `DATABASE_URL` is missing, stop and ask the user. Do not fall back to Docker.
- Use the direct host, not a pooler (on Neon, no `-pooler` in the host). The orchestrator holds session locks.
- Never print the URL, and never put it in a tracked file, commit, issue or pull request.
- CI is separate: GitHub Actions starts its own Postgres service container.

## Specs

- `docs/wayfinder/` is generated from GitHub issues. Edit the issue, then run `node docs/wayfinder/sync.mjs`.
