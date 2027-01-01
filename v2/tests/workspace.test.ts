import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TS_PACKAGES = ['packages/core', 'packages/contracts', 'packages/code', 'apps/api', 'apps/web', 'apps/extension']
const SKIPPED_DIRS = new Set(['node_modules', 'dist', '.next', '.venv', 'coverage'])

const read = (path: string) => readFileSync(join(ROOT, path), 'utf8')

function sourceFiles(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return SKIPPED_DIRS.has(entry.name) ? [] : sourceFiles(path, pattern)
    return pattern.test(entry.name) ? [path] : []
  })
}

/** Whether an import reaches outside v2/ or names a v1 package. */
function isForbidden(file: string, specifier: string): boolean {
  if (/^@sdlc(\/|$)/.test(specifier)) return true
  if (!specifier.startsWith('.') && !specifier.startsWith('/')) return false
  const target = relative(ROOT, resolve(dirname(file), specifier))
  return target === '..' || target.startsWith(`..${sep}`)
}

describe('layout', () => {
  it.each([...TS_PACKAGES.map((dir) => `${dir}/package.json`), 'services/orchestrator/pyproject.toml'])(
    'has %s',
    (path) => {
      expect(existsSync(join(ROOT, path))).toBe(true)
    },
  )

  it.each(TS_PACKAGES)('%s extends the shared tsconfig', (dir) => {
    const { config } = ts.parseConfigFileTextToJson('tsconfig.json', read(`${dir}/tsconfig.json`))
    expect(resolve(ROOT, dir, config.extends)).toBe(join(ROOT, 'tsconfig.base.json'))
  })
})

describe('root package.json', () => {
  const root = JSON.parse(read('package.json'))

  it('lists every TypeScript package as a workspace', () => {
    expect([...root.workspaces].sort()).toEqual([...TS_PACKAGES].sort())
  })

  it('pins Node in engines and .nvmrc', () => {
    expect(root.engines.node).toBe('^22.13.0 || >=24')
    expect(read('.nvmrc').trim()).toBe('24')
  })

  it.each([
    ...['typecheck', 'lint', 'test', 'test:db', 'build'],
    ...['db:up', 'db:down', 'db:migrate', 'db:seed', 'dev:api', 'dev:web', 'dev:orchestrator'],
  ])('has a %s script', (script) => {
    expect(root.scripts[script]).toBeTruthy()
  })
})

describe('repository root', () => {
  it('has no workspace or v1 folder beside v2/', () => {
    const cwd = resolve(ROOT, '..')
    const tracked = execFileSync('git', ['ls-files', '-z'], { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const entries = new Set(tracked.split('\0').map((path) => path.split('/')[0]))
    expect(entries).toContain('v2')
    const v1 = ['package.json', 'package-lock.json', 'docker-compose.yml', 'apps', 'packages', 'services', 'spike']
    expect(v1.filter((name) => entries.has(name))).toEqual([])
  })
})

describe('import boundary', () => {
  it('no TypeScript or JavaScript file imports from outside v2 or from a v1 package', () => {
    const files = sourceFiles(ROOT, /\.[cm]?[jt]sx?$/)
    expect(files.length).toBeGreaterThan(0)
    const violations = files.flatMap((file) =>
      ts
        .preProcessFile(readFileSync(file, 'utf8'), true, true)
        .importedFiles.filter(({ fileName }) => isForbidden(file, fileName))
        .map(({ fileName }) => `${relative(ROOT, file)} -> ${fileName}`),
    )
    expect(violations).toEqual([])
  })

  it('recognises forbidden and allowed imports', () => {
    const file = join(ROOT, 'apps/api/src/index.ts')
    expect(isForbidden(file, '../../../../apps/api/src/db/schema')).toBe(true)
    expect(isForbidden(file, '@sdlc/contracts')).toBe(true)
    expect(isForbidden(file, '../../../packages/core/src/index.js')).toBe(false)
    expect(isForbidden(file, '@adlc/contracts')).toBe(false)
  })
})
