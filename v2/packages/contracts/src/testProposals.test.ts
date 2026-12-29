import { describe, expect, it } from 'vitest'
import { TestSettingsSchema } from './debug.js'
import { proposeTestCommands } from './testProposals.js'

const fromScripts = (scripts: object, more: object = {}) =>
  proposeTestCommands({ 'package.json': JSON.stringify({ scripts, ...more }) }).map(({ command }) => command)

describe('proposed test commands', () => {
  it('come from the scripts, where "test" wins', () => {
    const scripts = { 'test:ci': 'vitest run --coverage', test: 'vitest run', e2e: 'playwright test' }
    expect(fromScripts(scripts)).toEqual([
      { name: 'Vitest tests', runner: 'vitest', command: 'npm test' },
      { name: 'Playwright tests', runner: 'playwright', command: 'npm run e2e' },
    ])
  })

  it('come from the packages when no script starts only the runner', () => {
    const scripts = { test: 'npm run build && jest', watch: 'jest --watch' }
    expect(fromScripts(scripts, { devDependencies: { jest: '30', '@playwright/test': '1' } })).toEqual([
      { name: 'Jest tests', runner: 'jest', command: 'npx jest' },
      { name: 'Playwright tests', runner: 'playwright', command: 'npx playwright test' },
    ])
  })

  it('know pytest', () => {
    const commandFor = (text: string) => proposeTestCommands({ 'pyproject.toml': text })[0]?.command.command
    expect(commandFor('[tool.pytest.ini_options]\ntestpaths = ["tests"]')).toBe('pytest')
    expect(commandFor('[dependency-groups]\ndev = [\n  "pytest>=8",\n]')).toBe('uv run pytest')
    expect(commandFor('# "pytest" is not used\n[project]\nname = "x"')).toBeUndefined()
  })

  it('are none for files that say nothing or cannot be read', () => {
    for (const text of ['', '{', '[]', 'null', '{"scripts":[1],"devDependencies":"jest"}', '{"scripts":{"test":1}}']) {
      expect(proposeTestCommands({ 'package.json': text })).toEqual([])
    }
    expect(proposeTestCommands({})).toEqual([])
    // A name of a script that would be more than a name in a command line.
    expect(fromScripts({ 'x; rm -rf .': 'vitest run' })).toEqual([])
  })

  it('can always be saved as they are', () => {
    const files = {
      'package.json': JSON.stringify({ devDependencies: { vitest: '1', jest: '1', '@playwright/test': '1' } }),
      'pyproject.toml': '[tool.pytest]',
    }
    const commands = proposeTestCommands(files).map(({ command }) => command)
    expect(commands).toHaveLength(4)
    expect(TestSettingsSchema.safeParse({ commands }).success).toBe(true)
  })
})
