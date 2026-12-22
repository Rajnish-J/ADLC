// Database commands: `tsx src/db/cli.ts migrate|seed`. Run them from v2/ with `npm run db:migrate` and `npm run db:seed`.
import { EnvError, loadDatabaseUrl } from '@adlc/core/env'
import { withDb } from './client.js'
import { runMigrations } from './migrate.js'
import { seed } from './seed.js'

const COMMANDS = {
  migrate: { run: runMigrations, done: 'Migrations are up to date.' },
  seed: { run: seed, done: 'Demo data and catalog defaults are in place.' },
}

/** The error code from Postgres or the network. Drizzle wraps the original error in `cause`. */
function errorCode(error: unknown): string | undefined {
  if (!(error instanceof Error)) return undefined
  return 'code' in error && typeof error.code === 'string' ? error.code : errorCode(error.cause)
}

function explain(error: unknown): unknown {
  if (error instanceof EnvError) return error.message
  const code = errorCode(error)
  if (code === 'ECONNREFUSED') return 'Cannot reach the database in DATABASE_URL. Start it with: npm run db:up'
  if (code === '42P01') return 'The database has no tables yet. Create them with: npm run db:migrate'
  return error
}

try {
  const name = process.argv[2]
  if (name !== 'migrate' && name !== 'seed') throw new Error('Usage: tsx src/db/cli.ts migrate|seed')
  await withDb(loadDatabaseUrl(process.env), COMMANDS[name].run)
  console.log(COMMANDS[name].done)
} catch (error) {
  console.error(explain(error))
  process.exit(1)
}
