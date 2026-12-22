import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, expect, it } from 'vitest'

const script = fileURLToPath(new URL('../scripts/with-env.mjs', import.meta.url))
let dir: string

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'adlc-env-'))
  writeFileSync(join(dir, '.env'), 'FROM_FILE=file\nIN_BOTH=file\n')
})
afterAll(() => rmSync(dir, { recursive: true }))

function run(code: string, { file = '.env', env = {} }: { file?: string; env?: Record<string, string> } = {}) {
  return spawnSync(process.execPath, [script, `--file=${join(dir, file)}`, 'node', '-e', code], {
    env: { PATH: process.env.PATH, ...env },
    encoding: 'utf8',
  })
}

it('passes the file to the command, and real variables win', () => {
  const { stdout } = run('console.log(process.env.FROM_FILE, process.env.IN_BOTH)', { env: { IN_BOTH: 'real' } })
  expect(stdout.trim()).toBe('file real')
})

it('runs without a file', () => {
  const { status, stdout } = run('console.log(process.env.IN_BOTH)', { file: 'missing', env: { IN_BOTH: 'real' } })
  expect([status, stdout.trim()]).toEqual([0, 'real'])
})

it('passes on the exit code', () => {
  expect(run('process.exit(3)').status).toBe(3)
})

it('explains its usage when there is no command', () => {
  const { status, stderr } = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  expect(status).toBe(2)
  expect(stderr).toContain('Usage:')
})
