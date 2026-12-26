import { defineConfig } from 'vitest/config'

// Tests against a real Postgres (DATABASE_URL). Each file creates its own database and drops it afterwards.
export default defineConfig({
  // The database can be a hosted one, where every query takes a network round trip.
  test: { include: ['apps/*/src/**/*.db.test.ts'], testTimeout: 30_000, hookTimeout: 60_000 },
})
