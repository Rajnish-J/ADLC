import { chmod, writeFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { cleanEnv, CommandProblem, fileFlags, isUnknownOnWindows, launchOf, reportFlags, wordsOf } from './command.js'

const PLACE = { file: '/a b/report', results: '/a b/results' }
const at = (isWindows: boolean, env: NodeJS.ProcessEnv = {}) => ({ folder: '/project', env, isWindows })

describe('a command', () => {
  it.each([
    ['npx vitest run', ['npx', 'vitest', 'run']],
    [`npx vitest run -t "adds up" 'a  b' x""y`, ['npx', 'vitest', 'run', '-t', 'adds up', 'a  b', 'xy']],
    [`pytest -k ''`, ['pytest', '-k', '']],
  ])('%s starts without a shell', (command, words) => expect(wordsOf(command, false)).toEqual(words))

  it.each([
    'npm run build && npm test',
    'CI=1 npm test',
    'npm test | tee log',
    'vitest run $FILES',
    'echo "$HOME"',
    'vitest run src/*.test.ts',
    'vitest "open',
    'a\\ b',
    '~/bin/test',
    '',
  ])('%s needs a shell', (command) => expect(wordsOf(command, false)).toBeNull())

  it('is read as cmd reads it on Windows', () => {
    expect(wordsOf('node tools\\test.js "a b"', true)).toEqual(['node', 'tools\\test.js', 'a b'])
    for (const command of ["echo 'a b'", 'echo %PATH%', 'a ^& b']) expect(wordsOf(command, true)).toBeNull()
  })
})

describe('starting a command', () => {
  const { flags } = reportFlags('vitest', PLACE)

  it('puts what is added behind it', () => {
    expect(launchOf('npx vitest run', flags, at(false))).toEqual({
      program: 'npx',
      args: ['vitest', 'run', ...flags],
    })
    expect(launchOf('npm test', ['--a'], at(false))).toEqual({ program: 'npm', args: ['test', '--', '--a'] })
    expect(launchOf('npm test -- --b', ['--a'], at(false))).toEqual({
      program: 'npm',
      args: ['test', '--', '--b', '--a'],
    })
    expect(launchOf('npm test', [], at(false))).toEqual({ program: 'npm', args: ['test'] })
    expect(launchOf('pnpm test', ['--a'], at(false))).toEqual({ program: 'pnpm', args: ['test', '--a'] })
  })

  it('quotes it for a shell', () => {
    expect(launchOf('CI=1 npm test', ['--o=/a b/r', "it's", '$(x)'], at(false))).toEqual({
      line: `CI=1 npm test -- '--o=/a b/r' 'it'\\''s' '$(x)'`,
    })
    expect(launchOf('npm test', ['--o=C:\\a b\\r'], at(true))).toEqual({ line: 'npm test -- "--o=C:\\a b\\r"' })
    expect(() => launchOf('npm test', ['%PATH%'], at(true))).toThrow(CommandProblem)
  })

  it('names what each runner writes', () => {
    expect(reportFlags('playwright', PLACE)).toEqual({
      flags: ['--reporter=list,json', '--trace=retain-on-failure', '--output=/a b/results'],
      env: { PLAYWRIGHT_JSON_OUTPUT_FILE: '/a b/report' },
    })
    expect(reportFlags('junit', PLACE)).toEqual({ flags: [], env: {} })
    expect(fileFlags('jest', ['a.test.ts'])).toEqual(['--runTestsByPath', 'a.test.ts'])
    expect(fileFlags('playwright', ['app/[id].spec.ts'])).toEqual(['app/\\[id\\]\\.spec\\.ts'])
    expect(() => fileFlags('junit', ['a'])).toThrow('as a whole')
  })

  it('keeps what VS Code sets for itself away', () => {
    expect(cleanEnv({ PATH: '/bin', ELECTRON_RUN_AS_NODE: '1', VSCODE_PID: '1' }, { A: 'b' })).toEqual({
      PATH: '/bin',
      FORCE_COLOR: '0',
      NoDefaultCurrentDirectoryInExePath: '1',
      A: 'b',
    })
  })
})

describe('a program on Windows', () => {
  let folder: TempFolder
  beforeEach(async () => {
    folder = await tempFolder()
  })
  afterEach(() => folder.remove())
  const program = async (name: string) => {
    await writeFile(folder.at(name), '')
    await chmod(folder.at(name), 0o755)
  }

  it('starts without a shell only when it is an .exe on the path', async () => {
    const place = at(true, { Path: folder.root })
    await program('uv.exe')
    await program('npm.cmd')
    expect(launchOf('uv run pytest', [], place)).toEqual({ program: folder.at('uv.exe'), args: ['run', 'pytest'] })
    expect(launchOf('npm test', [], place)).toEqual({ line: 'npm test' })
    expect(launchOf('npm.cmd test', [], place)).toEqual({ line: 'npm.cmd test' })
  })

  it('is unknown only when nothing of that name can start', async () => {
    await program('npm.cmd')
    const isUnknown = (command: string) =>
      isUnknownOnWindows(command, '/project', { Path: folder.root, PATHEXT: '.exe;.cmd' })
    expect(['nmp test', 'npm.exe test', 'bin\\none'].map(isUnknown)).toEqual([true, true, true])
    // The last ones are for cmd: a word of its own, and a line that only it can read.
    expect(['npm test', 'npm.cmd test', 'call x', 'nmp test && x'].map(isUnknown)).toEqual([false, false, false, false])
  })

  it('is not looked for in the folder of the project', async () => {
    await program('uv.exe')
    expect(launchOf('uv run pytest', [], { ...at(true, { Path: '/nowhere' }), folder: folder.root })).toEqual({
      line: 'uv run pytest',
    })
  })
})
