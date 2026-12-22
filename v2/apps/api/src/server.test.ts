import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { buildApp } from './app.js'

it('answers the health check', async () => {
  const response = await buildApp().inject('/health')
  expect(response.statusCode).toBe(200)
  expect(response.json()).toEqual({ status: 'ok', service: 'adlc-api' })
})

it('stops with a readable message when settings are missing', () => {
  const server = fileURLToPath(new URL('server.ts', import.meta.url))
  const result = spawnSync(process.execPath, ['--import', 'tsx', server], { env: {}, encoding: 'utf8' })
  expect(result.status).toBe(1)
  expect(result.stderr).toContain('DATABASE_URL is required.')
  expect(result.stderr).not.toContain('    at ')
}, 20_000)
