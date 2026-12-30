import { expect, it } from 'vitest'
import { lockFormatOf } from './lockFiles.js'

const read = (path: string, text: string) => {
  const format = lockFormatOf(path)
  if (!format || format === 'unknown') throw new Error(`${path} is ${format}`)
  return format.read(text).map(({ name, version, isDirect }) => [name, version, isDirect])
}

it('reads the lock file of npm, without the parts of the project itself', () => {
  const packages = {
    '': { name: 'shop', dependencies: { a: '^1.0.0' }, devDependencies: { alias: 'npm:real@2' } },
    'apps/web': { name: '@shop/web', dependencies: { '@x/y': '1' } },
    'node_modules/@shop/web': { resolved: 'apps/web', link: true },
    'node_modules/a': { version: '1.0.0' },
    'node_modules/a/node_modules/b': { version: '2.0.0' },
    'node_modules/@x/y': { version: '1.0.0' },
    'node_modules/alias': { name: 'real', version: '2.0.0' },
  }
  expect(read('web/package-lock.json', JSON.stringify({ lockfileVersion: 3, packages }))).toEqual([
    ['a', '1.0.0', true],
    ['b', '2.0.0', false],
    ['@x/y', '1.0.0', true],
    ['real', '2.0.0', true],
  ])
  const old = { dependencies: { a: { version: '1.0.0', dependencies: { b: { version: '2.0.0' } } } } }
  expect(read('package-lock.json', JSON.stringify(old))).toEqual([
    ['a', '1.0.0', null],
    ['b', '2.0.0', null],
  ])
})

it.each([
  [
    'yarn.lock',
    '# yarn lockfile v1\n\n"@x/y@^1", "@x/y@^1.2":\n  version "1.2.3"\n  dependencies:\n    b "^2"\n\nb@^2:\n  version "2.0.0"\n',
  ],
  [
    'yarn.lock',
    '__metadata:\n  version: 8\n\n"@x/y@npm:^1":\n  version: 1.2.3\n\n"b@npm:^2":\n  version: 2.0.0\n\n"shop@workspace:.":\n  version: 0.0.0-use.local\n',
  ],
  [
    'pnpm-lock.yaml',
    "lockfileVersion: '9.0'\nimporters:\n  .:\n    dependencies:\n      b:\n        version: 2.0.0\npackages:\n  '@x/y@1.2.3':\n    resolution: {}\n  b@2.0.0:\n    resolution: {}\nsnapshots:\n  b@2.0.0: {}\n",
  ],
  ['pnpm-lock.yaml', 'packages:\n\n  /@x/y@1.2.3(react@18.0.0):\n    dev: true\n\n  /b/2.0.0:\n    dev: true\n'],
])('reads %s in each of its forms', (path, text) => {
  expect(read(path, text)).toEqual([
    ['@x/y', '1.2.3', null],
    ['b', '2.0.0', null],
  ])
})

it('reads the files of other languages', () => {
  const entry = (name: string, more: string) => `[[package]]\nname = "${name}"\nversion = "1.0.0"\n${more}\n`
  const uv =
    entry('shop', 'source = { editable = "." }') + entry('httpx', 'source = { registry = "https://pypi.org/simple" }')
  expect(read('uv.lock', `version = 1\n\n${uv}`)).toEqual([['httpx', '1.0.0', null]])
  const cargo = entry('shop', '') + entry('serde', 'source = "registry+https://github.com/rust-lang/crates.io-index"')
  expect(read('Cargo.lock', cargo)).toEqual([['serde', '1.0.0', null]])
  expect(read('poetry.lock', entry('httpx', ''))).toEqual([['httpx', '1.0.0', null]])
  expect(read('requirements-dev.txt', '# all\n-r base.txt\nHTTPX[http2]==0.27.0  # web\n\nrich>=13\n')).toEqual([
    ['httpx', '0.27.0', null],
    ['rich', '', null],
  ])
  const go =
    'module acme.io/shop\n\ngo 1.23\n\nrequire (\n\tgithub.com/a/b v1.2.3\n\tgolang.org/x/net v0.1.0 // indirect\n)\n'
  expect(read('go.mod', go)).toEqual([
    ['github.com/a/b', 'v1.2.3', true],
    ['golang.org/x/net', 'v0.1.0', false],
  ])
  const composer = { packages: [{ name: 'a/b', version: 'v1' }], 'packages-dev': [{ name: 'c/d', version: 'v2' }] }
  expect(read('composer.lock', JSON.stringify(composer)).map(([name]) => name)).toEqual(['a/b', 'c/d'])
  const gems =
    'GEM\n  remote: https://rubygems.org/\n  specs:\n    rails (7.1.0)\n      rack (>= 2)\n    rack (3.0.0)\n\nDEPENDENCIES\n  rails\n'
  expect(read('Gemfile.lock', gems).map(([name]) => name)).toEqual(['rails', 'rack'])
})

it('knows which files it cannot read, and which name no packages', () => {
  for (const path of ['bun.lock', 'a/pom.xml', 'Shop.csproj']) expect(lockFormatOf(path), path).toBe('unknown')
  for (const path of ['a.ts', 'package.json', 'my-package-lock.json', 'toString']) expect(lockFormatOf(path)).toBeNull()
})
