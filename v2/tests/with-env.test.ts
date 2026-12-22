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

function run(
  code: string,
  { file = '.env', env = {}, args = [] }: { file?: string; env?: Record<string, string>; args?: string[] } = {},
) {
  return spawnSync(process.execPath, [script, `--file=${join(dir, file)}`, 'node', '-e', code, ...args], {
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

it('passes each argument on whole, whatever it holds', () => {
  const tricky = 'two words & "quotes" %PATH% (parens) | pipe'
  const { stdout } = run('console.log(process.argv[1])', { args: [tricky] })
  expect(stdout.trim()).toBe(tricky)
})

it('exits with 127 when the command does not exist', () => {
  const { status, stderr } = spawnSync(
    process.execPath,
    [script, `--file=${join(dir, '.env')}`, 'adlc-no-such-command'],
    {
      env: { PATH: process.env.PATH },
      encoding: 'utf8',
    },
  )
  expect(status).toBe(127)
  expect(stderr).toContain('Could not run adlc-no-such-command')
})

// npm and npx are .cmd files on Windows, and cmd.exe parses their arguments again.
it.runIf(process.platform === 'win32')('runs a .cmd file from PATH with its arguments whole', () => {
  writeFileSync(join(dir, 'adlc-echo.cmd'), '@echo off\r\necho %~1\r\n')
  const { stdout } = spawnSync(process.execPath, [script, `--file=${join(dir, '.env')}`, 'adlc-echo', 'two words'], {
    env: { PATH: `${dir};${process.env.PATH}` },
    encoding: 'utf8',
  })
  expect(stdout.trim()).toBe('two words')
})

it('explains its usage when there is no command', () => {
  const { status, stderr } = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  expect(status).toBe(2)
  expect(stderr).toContain('Usage:')
})
