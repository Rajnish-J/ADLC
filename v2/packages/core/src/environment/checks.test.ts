import { expect, it } from 'vitest'
import { proposeChecks } from './index.js'

const scripts = (all: Record<string, string>) => JSON.stringify({ scripts: all })

it('takes the scripts of a package, with the program that its lock file belongs to', () => {
  const found = proposeChecks([
    { path: 'web/package.json', content: scripts({ test: 'vitest', fmt: 'prettier -w .' }) },
    {
      path: 'package.json',
      content: scripts({ test: 'npm test -ws', lint: 'eslint .', typecheck: 'tsc', build: 'vite' }),
    },
    { path: 'web/pnpm-lock.yaml', content: '' },
    { path: 'package-lock.json', content: '' },
  ])
  expect(found).toEqual({
    test: [
      { command: 'npm run test', folder: '' },
      { command: 'pnpm run test', folder: 'web' },
    ],
    lint: [{ command: 'npm run lint', folder: '' }],
    build: [{ command: 'npm run build', folder: '' }],
    typecheck: [{ command: 'npm run typecheck', folder: '' }],
    format: [{ command: 'pnpm run fmt', folder: 'web' }],
  })
})

it('takes the tools that a Python project names', () => {
  const content = '[dependency-groups]\ndev = [\n  "pytest>=8",\n  "mypy",\n]\n[tool.ruff]\nline-length = 100\n'
  const found = proposeChecks([
    { path: 'api/pyproject.toml', content },
    { path: 'api/uv.lock', content: '' },
    { path: 'old/pyproject.toml', content: '[project]\nname = "pytest-like"\n' },
    { path: 'old/pytest.ini', content: '' },
  ])
  expect(found.test).toEqual([
    { command: 'uv run pytest', folder: 'api' },
    { command: 'pytest', folder: 'old' },
  ])
  expect(found.lint).toEqual([{ command: 'uv run ruff check .', folder: 'api' }])
  expect(found.typecheck).toEqual([{ command: 'uv run mypy .', folder: 'api' }])
  expect(found.build).toEqual([])
})

it('leaves out what is no script, and what npm writes into a new package', () => {
  const found = proposeChecks([
    { path: 'package.json', content: scripts({ test: 'echo "Error: no test specified" && exit 1' }) },
    { path: 'a/package.json', content: '{not json' },
    { path: 'b/package.json', content: '{"scripts":{"test":7}}' },
  ])
  expect(Object.values(found).flat()).toEqual([])
})
