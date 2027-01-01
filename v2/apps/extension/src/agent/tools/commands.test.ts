import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { setTimeout as wait } from 'node:timers/promises'
import { tempFolder, type TempFolder } from '../../testing/folder.js'
import { AgentFolder } from '../paths.js'
import type { Shell } from '../shell.js'
import { shortOutput } from '../shell.js'
import { commandTools } from './commands.js'

let folder: TempFolder
let shell: Shell
beforeEach(async () => {
  folder = await tempFolder()
  shell = { folder: await AgentFolder.open(folder.root), git: async () => null }
})
afterEach(() => folder.remove())

const never = new AbortController().signal
async function prepare(name: string, input: object) {
  const tool = commandTools(shell).find((one) => one.name === name)!
  expect(tool.changes).toBe(true)
  const call = await tool.prepare(tool.input.parse(input), never)
  if (call.question?.kind !== 'command') throw new Error('It asks for a command')
  return { ...call, question: call.question }
}
const run = async (name: string, input: object, signal = never) => (await prepare(name, input)).run(signal)
/** A script in the folder, so that no shell has to understand its text. */
async function script(text: string, name = 'job.mjs'): Promise<string> {
  await folder.write(name, text)
  return `node ${name}`
}

describe('run_command', () => {
  it('asks for exactly the command, and where it runs', async () => {
    await folder.write('web/a.txt', '')
    const { question, label } = await prepare('run_command', { command: 'npm  test && echo "a"', folder: 'web' })
    expect(question).toEqual({
      kind: 'command',
      title: 'Run this command in web?',
      command: 'npm  test && echo "a"',
      folder: 'web',
    })
    expect(label).toBe('Run npm  test && echo "a" in web')
  })

  it('runs it in its folder and says how it ended', async () => {
    await folder.write('web/where.mjs', 'console.log(process.cwd())')
    const good = await run('run_command', { command: 'node where.mjs', folder: 'web' })
    expect(good).toMatch(/^node where\.mjs\nIt ended well \(exit code 0\) after [\d.]+ seconds\.\n\n.*web$/)
    const bad = await run('run_command', { command: await script('console.error("no"); process.exit(3)') })
    expect(bad).toMatch(/It failed \(exit code 3\)[^]*no$/)
    expect(await run('run_command', { command: await script('') })).toContain('It printed nothing.')
  })

  it('uses the shell of the system', async () => {
    expect(await run('run_command', { command: 'echo one && echo two' })).toMatch(/one\s+two$/)
  })

  it('refuses what takes work away, what is hidden and what is outside', async () => {
    await expect(run('run_command', { command: 'npm test && git -c a.b=c push' })).rejects.toThrow('Only the person')
    await expect(run('run_command', { command: 'npm test\ngit status' })).rejects.toThrow('one line')
    await expect(run('run_command', { command: 'npm\u202e test' })).rejects.toThrow('nobody can see')
    await expect(run('run_command', { command: 'ls', folder: '..' })).rejects.toThrow('..')
    await expect(run('run_command', { command: 'ls', folder: 'gone' })).rejects.toThrow('no folder gone')
  })

  it('follows the rules of the project', async () => {
    const seen: string[] = []
    shell.forbids = (command) => (command.includes('deploy') ? 'A rule forbids it.' : null)
    shell.ran = (command) => seen.push(command)
    await expect(run('run_command', { command: 'npm run deploy' })).rejects.toThrow('A rule forbids it.')
    await run('run_command', { command: 'echo a' })
    expect(seen).toEqual(['echo a'])
  })

  it('takes secrets out of what the model gets', async () => {
    const token = `ghp_${'a1B2'.repeat(9)}`
    await folder.write('.env', 'DB=postgres-of-mine-123\n')
    const command = await script(`console.log('${token}', 'postgres-of-mine-' + '123')`)
    const found = await run('run_command', { command })
    expect(found).not.toContain(token)
    expect(found).not.toContain('postgres-of-mine')
  })

  it('keeps the end of a long output', async () => {
    const command = await script('for (let i = 0; i < 9000; i++) console.log("line " + i); console.log("the error")')
    const found = await run('run_command', { command })
    expect(found.length).toBeLessThan(31_000)
    expect(found).toContain('line 0\n')
    expect(found).toMatch(/characters left out[^]*the error$/)
  })

  it.each(['time', 'person'])('stops it with everything it started, when the %s says so', async (who) => {
    await folder.write(
      'child.mjs',
      'import { appendFileSync } from "node:fs"; setInterval(() => appendFileSync("beats", "x"), 50)',
    )
    const command = await script(
      'import { spawn } from "node:child_process"; console.log("began"); spawn(process.execPath, ["child.mjs"]); setInterval(() => {}, 1000)',
    )
    const stop = new AbortController()
    const call = await prepare('run_command', { command, timeout_seconds: who === 'time' ? 3 : 60 })
    const ended = call.run(stop.signal).catch((error: Error) => error)
    await expect.poll(() => folder.exists('beats'), { timeout: 20_000 }).toBe(true)
    if (who === 'person') stop.abort(new Error('stopped'))
    const error = (await ended) as Error
    expect(error.message).toMatch(who === 'time' ? /more than 3 seconds[^]*began/ : 'stopped')
    // Long enough for a program that is still there to write again.
    await wait(300)
    const beats = await folder.read('beats')
    await wait(500)
    expect(await folder.read('beats')).toBe(beats)
  })
})

describe('checks', () => {
  const PACKAGE = JSON.stringify({ scripts: { test: 'vitest run', lint: 'eslint .', 'type-check': 'tsc' } })

  it('come from the description of the environment', async () => {
    await folder.write('package.json', PACKAGE)
    await folder.write(
      '.adlc/environment.yaml',
      'version: 1\nservices:\n  api:\n    command: node a\n    port: 4000\ncommands:\n  test:\n    - command: node own.mjs ${port.api}\n      folder: web\n    - node top.mjs\n',
    )
    await folder.write('web/own.mjs', 'console.log("own tests", process.argv[2])')
    const { question } = await prepare('run_tests', {})
    expect(question).toMatchObject({ command: 'node own.mjs 4000', folder: 'web', title: 'Run the tests in web?' })
    expect(question.note).toContain('.adlc/environment.yaml')
    expect(await run('run_tests', {})).toMatch(/own tests 4000[^]*the top folder \(\.\): node top\.mjs/)
    expect((await prepare('run_tests', { folder: '.' })).question.command).toBe('node top.mjs')
    await expect(prepare('run_tests', { folder: 'api' })).rejects.toThrow('There is none for api')
    // A kind that is not described is still proposed.
    expect((await prepare('run_lint', {})).question.command).toBe('npm run lint')
  })

  it('are proposed from the files of the project', async () => {
    await folder.write('package.json', PACKAGE)
    await folder.write('pnpm-lock.yaml', '')
    await folder.write('api/pyproject.toml', '[tool.ruff]\nline-length = 100\n[tool.mypy]\n')
    await folder.write('api/uv.lock', '')
    const question = async (name: string, input = {}) => (await prepare(name, input)).question
    expect(await question('run_tests', { arguments: ['src/a b.test.ts'] })).toMatchObject({
      command: process.platform === 'win32' ? 'pnpm run test "src/a b.test.ts"' : "pnpm run test 'src/a b.test.ts'",
      note: 'Proposed from the files of the project.',
    })
    expect((await question('run_typecheck')).command).toBe('pnpm run type-check')
    expect(await question('run_typecheck', { folder: 'api' })).toMatchObject({
      command: 'uv run mypy .',
      folder: 'api',
    })
    expect((await question('run_format')).command).toBe('uv run ruff format .')
  })

  it('say what to do when the project has none', async () => {
    await folder.write('package.json', '{"scripts":{"test":"echo \\"Error: no test specified\\" && exit 1"}}')
    await expect(prepare('run_tests', {})).rejects.toThrow('.adlc/environment.yaml under commands, test')
    await expect(prepare('run_build', {})).rejects.toThrow('use run_command')
  })

  it('cannot bring a second command along', async () => {
    await folder.write('package.json', PACKAGE)
    const { question } = await prepare('run_lint', { arguments: ['a', '&&', 'git', 'push'] }).catch((error: Error) => ({
      question: error.message,
    }))
    // Either it is refused, or the signs are only text for the program.
    expect(JSON.stringify(question)).toMatch(/is refused|'&&'|\\"&&\\"/)
  })
})

it('cuts at whole lines', () => {
  const text = Array.from({ length: 100 }, (_, i) => `line ${i}`).join('\n')
  expect(shortOutput(text, 20, 30)).toMatch(
    /^line 0\nline 1\nline 2\n\n\[\.\.\. \d+ characters[^\n]*\n\nline 97\nline 98\nline 99$/,
  )
  expect(shortOutput('short', 20, 30)).toBe('short')
})
