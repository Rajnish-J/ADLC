import { fileURLToPath } from 'node:url'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: {
    alias: {
      // The web app's import alias, as in apps/web/tsconfig.json.
      '@': fileURLToPath(new URL('apps/web/src', import.meta.url)),
      // Exists only inside VS Code.
      vscode: fileURLToPath(new URL('apps/extension/src/testing/vscode.ts', import.meta.url)),
    },
  },
  test: {
    include: ['tests/**/*.test.ts', 'packages/*/src/**/*.test.ts', 'apps/*/src/**/*.test.ts'],
    setupFiles: [fileURLToPath(new URL('tests/patience.ts', import.meta.url))],
    // These need a running Postgres, npm run test:db, or the network, npm run test:templates.
    exclude: [...configDefaults.exclude, '**/*.db.test.ts', '**/*.install.test.ts'],
  },
})
