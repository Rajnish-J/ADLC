// Database commands: `tsx src/db/cli.ts migrate|seed`. Run them from v2/ with `npm run db:migrate` and `npm run db:seed`.
import { loadDatabaseUrl } from '@adlc/core/env'
import { withDb } from './client.js'
import { explain } from './explain.js'
import { runMigrations } from './migrate.js'
import { seed } from './seed.js'

const COMMANDS = {
  migrate: { run: runMigrations, done: 'Migrations are up to date.' },
  seed: { run: seed, done: 'Demo data and catalog defaults are in place.' },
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
