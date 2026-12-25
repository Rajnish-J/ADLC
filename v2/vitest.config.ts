import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  // The web app's import alias, as in apps/web/tsconfig.json.
  resolve: { alias: { '@': fileURLToPath(new URL('apps/web/src', import.meta.url)) } },
  test: {
    include: ['tests/**/*.test.ts', 'packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
    // These need a running Postgres: npm run test:db.
    exclude: [...configDefaults.exclude, '**/*.db.test.ts'],
  },
})
