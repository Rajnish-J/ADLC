# 0005: Environment loading and validation

**Status:** accepted, 2026-12-22 ([#3](https://github.com/Rajnish-J/ADLC/issues/3))

## Context

The API and web app (TypeScript) and the orchestrator (Python) need the same settings. In v1 each service read
the `.env` file in its own way and validated it separately.

## Decision

- **One loader.** `v2/scripts/with-env.mjs` reads `v2/.env` and starts a command with it. Every root script that runs a
  service or touches the database uses it. Services never read the file themselves. Variables that are already set win.
- **Each service validates its environment before it starts,** in `packages/core/src/env.ts` and in
  `services/orchestrator/app/config.py`. Both are tested with the same cases, `v2/tests/env-cases.json`.
- **Rules:**
  - Missing `DATABASE_URL` or `ORCHESTRATOR_TOKEN` stops the API and the orchestrator. The web app uses neither.
  - An optional feature with none of its variables set is off, and the service logs it as not configured.
  - A partly configured feature, or a malformed value, stops the service.
  - An empty value counts as not set.
- The error lists every problem at once, never shows values, and the process exits with code 1.

## Consequences

- Adding a variable means changing `.env.example`, both validators and the shared cases. Tests fail if `.env.example`
  or the shared cases disagree with the code.
- Starting a service without the root scripts, for example in production, needs its variables in the real environment.
- Features added later tightened the rules. With `AUTH_MODE=oauth` the web app also needs its session secret and signing
  key, and the API its key set ([0006](0006-identity-linking-and-session-model.md)). In production `ORCHESTRATOR_TOKEN`
  must have at least 32 characters.

## Alternatives considered

- **Each service loads `.env` itself:** two parsers with different quoting and precedence rules.
- **Zod and pydantic-settings:** neither expresses "all or none of these" directly, and their messages would differ.
