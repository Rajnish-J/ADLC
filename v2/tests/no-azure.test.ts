// v2 is cloud-agnostic: no service may depend on an Azure SDK or read an Azure setting (#52, ADR 0007).
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const V2 = fileURLToPath(new URL('..', import.meta.url))
const SKIP = new Set(['node_modules', 'dist', '.next', '.venv', '__pycache__', 'coverage'])
const SOURCE = /\.(ts|tsx|mjs|py)$/
const TESTS = /(\.test\.tsx?|[\\/]tests[\\/].*)$/
const AZURE_USE =
  /(from\s+['"]|import\s*\(\s*['"]|require\(\s*['"])(@azure|@ai-sdk\/azure)|^\s*(from|import)\s+azure\b|AZURE_/m
const AZURE_PACKAGE = /"(@azure\/|@ai-sdk\/azure)|["']azure[-_a-z]*[<>=~[]|AZURE_/

const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (SKIP.has(entry.name)) return []
    const path = join(dir, entry.name)
    return entry.isDirectory() ? files(path) : [path]
  })

const matching = (paths: string[], pattern: RegExp) =>
  paths.filter((path) => pattern.test(readFileSync(path, 'utf8'))).map((path) => relative(V2, path))

const all = ['apps', 'packages', 'services', 'scripts'].flatMap((dir) => files(join(V2, dir)))

it('imports no Azure SDK and reads no Azure variable', () => {
  const sources = all.filter((path) => SOURCE.test(path) && !TESTS.test(relative(V2, path)))
  expect(sources.length).toBeGreaterThan(50)
  expect(matching(sources, AZURE_USE)).toEqual([])
})

it('has no Azure package or setting in a manifest or .env.example', () => {
  const manifests = all.filter((path) => /(package\.json|pyproject\.toml)$/.test(path))
  expect(matching([...manifests, join(V2, 'package.json'), join(V2, '.env.example')], AZURE_PACKAGE)).toEqual([])
})
