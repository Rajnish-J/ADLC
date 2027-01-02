import { defineConfig, devices } from '@playwright/test'
import { FAKE_AI_PORT, FAKE_MODEL } from './e2e/fakeAiSettings.ts'
import { GITHUB_CLIENT } from './e2e/fakeGitHub.ts'

const CI = Boolean(process.env.CI)
const FAKE_AI = `http://127.0.0.1:${FAKE_AI_PORT}/v1`
// Never a real provider, whatever v2/.env says.
const AI_ENV = { AI_BASE_URL: FAKE_AI, AI_API_KEY: 'fake', AI_CHAT_MODEL: FAKE_MODEL, AI_EMBEDDING_MODEL: '' }

// Browser tests against the orchestrator, the API and the web app: npm run test:e2e. The database must be migrated and
// seeded. The servers run in dev mode, because signing in as a seeded user is refused in production (ADR 0006).
export default defineConfig({
  testDir: 'e2e',
  globalTeardown: './e2e/globalTeardown.ts',
  // The first visit of a page also compiles it.
  timeout: 60_000,
  expect: { timeout: 20_000 },
  // They share servers that compile pages on demand. In parallel, a click can come before its page is ready.
  workers: 1,
  forbidOnly: CI,
  retries: CI ? 1 : 0,
  reporter: CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:3000', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      name: 'orchestrator',
      command: 'uv run --directory services/orchestrator python -m app',
      url: 'http://127.0.0.1:4100/health',
      reuseExistingServer: !CI,
      // It asks the model only about projects whose owner allows it.
      env: AI_ENV,
    },
    {
      name: 'fake-ai',
      command: 'node --experimental-strip-types e2e/fakeAi.ts',
      url: `${FAKE_AI}/models`,
      reuseExistingServer: !CI,
    },
    {
      name: 'api',
      command: 'npx tsx e2e/api.ts',
      url: 'http://127.0.0.1:4000/health',
      reuseExistingServer: !CI,
      // A test adds the fake provider a second time, as an organization admin would.
      env: { ...AI_ENV, ...GITHUB_CLIENT, AI_ALLOW_PRIVATE_ADDRESSES: 'true' },
    },
    {
      name: 'web',
      command: 'npm run dev -w @adlc/web',
      url: 'http://localhost:3000/login',
      reuseExistingServer: !CI,
      // Only with a stand-in for GitHub: the tests never open the real one.
      env: GITHUB_CLIENT,
    },
  ].map((server) => ({
    ...server,
    // Keeps its output in test-results/logs. A server that was running already is used as it is, without a log.
    command: `node --experimental-strip-types e2e/withLog.ts ${server.name} ${server.command}`,
    timeout: 120_000,
  })),
})
