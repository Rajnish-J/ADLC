import { defineConfig } from 'vitest/config'

// Tests against a real Postgres (DATABASE_URL). Each file creates its own database and drops it afterwards.
export default defineConfig({
  test: { include: ['apps/*/src/**/*.db.test.ts'], hookTimeout: 30_000 },
})
