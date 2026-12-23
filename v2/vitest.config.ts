import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
    // These need a running Postgres: npm run test:db.
    exclude: [...configDefaults.exclude, '**/*.db.test.ts'],
  },
})
