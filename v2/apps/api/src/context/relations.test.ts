import { expect, it } from 'vitest'
import { changedTogether, filesOfCommits } from './history.js'
import { readCode } from './reader.js'
import { isTestFile } from '@adlc/core'
import { isConfigFile, looseJson, relationsOf } from './relations.js'

/** The relations of these files, as one line each. */
async function relate(files: Record<string, string>): Promise<string[]> {
  const read = await Promise.all(
    Object.entries(files).map(async ([path, text]) => ({ path, ...(await readCode(path, text)) })),
  )
  const configs = new Map(Object.entries(files).filter(([path]) => isConfigFile(path)))
  const edges = await relationsOf(read, new Set(Object.keys(files)), configs)
  return edges.map((edge) => {
    const [from, to] = [`${edge.fromPath}#${edge.fromSymbol}`, `${edge.toPath}#${edge.toSymbol}`]
    return `${edge.kind} ${from} ${to}${edge.certainty === 'likely' ? ' ?' : ''}`
  })
}

it('follows an import through files that pass it on', async () => {
  const edges = await relate({
    'src/a.ts': "import { pay } from './index.js'\nexport function a() { pay() }",
    'src/index.ts': "export { charge as pay } from './payments'\n",
    'src/payments.ts': 'export function charge() {}',
  })
  expect(edges).toEqual([
    'imports src/a.ts# src/payments.ts#charge',
    'calls src/a.ts#a src/payments.ts#charge',
    'imports src/index.ts# src/payments.ts#charge',
  ])
})

it('does not go round in circles', async () => {
  const edges = await relate({
    'a.ts': "export * from './b'\nimport { gone } from './b'\ngone()",
    'b.ts': "export * from './a'",
  })
  expect(edges).toEqual(['imports a.ts# b.ts#', 'imports b.ts# a.ts#'])
})

it('knows the aliases of a tsconfig, and the packages of the repository', async () => {
  const edges = await relate({
    'web/tsconfig.json': '{\n  // Aliases\n  "compilerOptions": { "paths": { "@/*": ["./src/*"], } },\n}',
    'web/src/page.ts':
      "import { x } from '@/lib/x'\nimport { y } from '@acme/core'\nimport { z } from '@acme/core/z'\nx(); y(); z()",
    'web/src/lib/x.ts': 'export const x = () => 1',
    'core/package.json':
      '{ "name": "@acme/core", "exports": { ".": { "types": "./dist/index.d.ts" }, "./z": "./dist/z.js" } }',
    'core/src/index.ts': 'export function y() {}',
    'core/src/z.ts': 'export function z() {}',
  })
  expect(edges.filter((edge) => edge.startsWith('calls'))).toEqual([
    'calls web/src/page.ts# web/src/lib/x.ts#x',
    'calls web/src/page.ts# core/src/index.ts#y',
    'calls web/src/page.ts# core/src/z.ts#z',
  ])
})

it('says that a method is likely only when its file is imported', async () => {
  const service = 'export class Service { charge() {} get() {} }'
  const use = (start: string) => `${start}\nexport function run(service: any) { service.charge(); service.get() }`
  expect(await relate({ 'a.ts': use("import { Service } from './service'"), 'service.ts': service })).toEqual([
    'imports a.ts# service.ts#Service',
    'calls a.ts#run service.ts#Service.charge ?',
  ])
  expect(await relate({ 'a.ts': use(''), 'service.ts': service })).toEqual([])
})

it('knows calls on this, and on a class or a module by its name', async () => {
  const edges = await relate({
    'a.ts':
      "import * as pay from './pay'\nimport { Money } from './pay'\nclass A { b() { this.c() } c() { pay.charge(); Money.of() } }",
    'pay.ts': 'export function charge() {}\nexport class Money { static of() {} }',
  })
  expect(edges.filter((edge) => edge.startsWith('calls'))).toEqual([
    'calls a.ts#A.b a.ts#A.c',
    'calls a.ts#A.c pay.ts#charge',
    'calls a.ts#A.c pay.ts#Money.of',
  ])
})

it('finds the modules of Python', async () => {
  const edges = await relate({
    'svc/app/main.py':
      'from app.db import tables\nfrom .pay import charge\n\n@app.post("/pay")\ndef pay():\n    charge()\n    tables.users.insert()\n    select(tables.users)\n',
    'svc/app/pay.py': 'def charge(): ...\n',
    'svc/app/db/__init__.py': '',
    'svc/app/db/tables.py': 'users = Table("users")\n',
    'svc/tests/test_pay_db.py': 'from app.pay import charge\n',
  })
  expect(edges).toEqual([
    'imports svc/app/main.py# svc/app/db/tables.py#',
    'imports svc/app/main.py# svc/app/pay.py#charge',
    'calls svc/app/main.py#pay svc/app/pay.py#charge',
    'routes_to svc/app/main.py#POST /pay svc/app/main.py#pay',
    'imports svc/tests/test_pay_db.py# svc/app/pay.py#charge',
    'tests svc/tests/test_pay_db.py# svc/app/pay.py#',
  ])
})

it('says who uses a table', async () => {
  const edges = await relate({
    'schema.ts': "export const users = pgTable('users', {})\nexport const orders = pgTable('orders', { user: users })",
    'service.ts': "import { users } from './schema'\nexport const list = () => db.select().from(users)",
  })
  expect(edges).toEqual([
    'uses_table schema.ts#orders schema.ts#users',
    'imports service.ts# schema.ts#users',
    'uses_table service.ts#list schema.ts#users',
  ])
})

it('leads from an address to its function', async () => {
  const edges = await relate({
    'app/(shop)/orders/[id]/page.tsx': 'export default function OrderPage() { return null }',
    'app/api/orders/route.ts': 'export async function POST() {}\nexport const dynamic = true',
    'routes.ts':
      "import { list } from './service'\napp.get('/orders', async (request) => list(parse(request)))\nfunction parse() {}",
    'service.ts': 'export function list() {}',
  })
  expect(edges.filter((edge) => edge.startsWith('routes_to'))).toEqual([
    'routes_to app/(shop)/orders/[id]/page.tsx#PAGE /orders/[id] app/(shop)/orders/[id]/page.tsx#OrderPage',
    'routes_to app/api/orders/route.ts#POST /api/orders app/api/orders/route.ts#POST',
    'routes_to routes.ts#GET /orders service.ts#list ?',
    'routes_to routes.ts#GET /orders routes.ts#parse ?',
  ])
})

it('says what a test is about: first the file of the same name, then what it imports', async () => {
  const edges = await relate({
    'pay.ts': 'export function charge() {}',
    'other.ts': 'export function other() {}',
    'pay.db.test.ts': "import { charge } from './pay'\nimport { other } from './other'",
    'e2e/checkout.spec.ts': "import { other } from '../other'",
  })
  expect(edges.filter((edge) => edge.startsWith('tests'))).toEqual([
    'tests pay.db.test.ts# pay.ts#',
    'tests e2e/checkout.spec.ts# other.ts# ?',
  ])
})

it('knows a test by the name of its file', () => {
  const tests = ['a.test.ts', 'x/b.spec.jsx', 'tests/test_a.py', 'a_test.py', '__tests__/a.js']
  expect(tests.filter(isTestFile)).toEqual(tests)
  expect(['a.ts', 'latest.py', 'contest.ts', 'testing.md'].filter(isTestFile)).toEqual([])
})

it('reads JSON with comments, and nothing from what is not JSON', () => {
  expect(looseJson('{ "a": "// no, comment", /* x */ "b": [1, 2,], }')).toEqual({ a: '// no, comment', b: [1, 2] })
  expect(looseJson('nope')).toEqual({})
})

it('reads the files of each commit', () => {
  expect(filesOfCommits('\u0001\0\na.ts\0b ä.ts\0\u0001\0\u0001\0\na.ts\0')).toEqual([['a.ts', 'b ä.ts'], [], ['a.ts']])
  expect(filesOfCommits('')).toEqual([])
})

it('says which files change together, from the second time on', () => {
  const big = Array.from({ length: 31 }, (_, i) => `${i}.ts`)
  const commits = [['b.ts', 'a.ts', 'gone.ts'], ['a.ts', 'b.ts', 'c.ts', 'gone.ts'], ['a.ts', 'c.ts', 'x.ts'], big, big]
  const edges = changedTogether(commits, new Set(['a.ts', 'b.ts', 'c.ts', 'x.ts', ...big]))
  expect(edges.map(({ fromPath, toPath, times }) => [fromPath, toPath, times])).toEqual([
    ['a.ts', 'b.ts', 2],
    ['a.ts', 'c.ts', 2],
  ])
})
