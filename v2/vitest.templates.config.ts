import { defineConfig } from 'vitest/config'

// Makes a project from each template, installs its packages and runs its own checks. It needs the network, npm and uv.
export default defineConfig({
  test: { include: ['apps/extension/src/**/*.install.test.ts'], testTimeout: 300_000, maxConcurrency: 2 },
})
