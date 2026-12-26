import { defineConfig, devices } from '@playwright/test'

const CI = Boolean(process.env.CI)

// Browser tests against the orchestrator, the API and the web app: npm run test:e2e. The database must be migrated and
// seeded. The servers run in dev mode, because signing in as a seeded user is refused in production (ADR 0006).
export default defineConfig({
  testDir: 'e2e',
  // The first visit of a page also compiles it.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  // They share servers that compile pages on demand. In parallel, a click can come before its page is ready.
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'uv run --directory services/orchestrator python -m app',
      url: 'http://127.0.0.1:4100/health',
      reuseExistingServer: !CI,
    },
    { command: 'npm run dev -w @adlc/api', url: 'http://127.0.0.1:4000/health', reuseExistingServer: !CI },
    { command: 'npm run dev -w @adlc/web', url: 'http://localhost:3000/login', reuseExistingServer: !CI },
  ].map((server) => ({ ...server, timeout: 120_000 })),
})
