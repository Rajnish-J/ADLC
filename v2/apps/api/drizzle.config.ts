import { defineConfig } from 'drizzle-kit'

// Used by `npm run db:generate -w @adlc/api`, which writes a migration for the changes in schema.ts.
export default defineConfig({ dialect: 'postgresql', schema: './src/db/schema.ts', out: './migrations' })
