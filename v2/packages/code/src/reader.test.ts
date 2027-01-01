import { CODE_PARSE_MAX_BYTES } from '@adlc/contracts'
import { describe, expect, it } from 'vitest'
import { languageOf, readCode, type FileRead } from './reader.js'

const symbolsOf = ({ symbols }: FileRead) =>
  symbols.map((symbol) => {
    const name = symbol.container ? `${symbol.container}.${symbol.name}` : symbol.name
    return `${symbol.exported ? '+' : '-'} ${symbol.kind} ${name} ${symbol.startLine}-${symbol.endLine}`
  })

it('knows a language by the name of the file', () => {
  const paths = ['a.ts', 'a.d.ts', 'b.TSX', 'c.mjs', 'd.py', 'e.sql', 'f.md', 'Makefile', 'x.constructor']
  expect(paths.map(languageOf)).toEqual([
    'typescript',
    'typescript',
    'typescript',
    'javascript',
    'python',
    'sql',
    null,
    null,
    null,
  ])
})

describe('TypeScript', () => {
  const code = `import def, { charge as pay, type Order } from './payments.js'
import * as db from '@acme/db'
export { retry as again } from './retry.js'
export * from './types.js'

/** A comment. */
export async function handle(order: Order): Promise<void> {
  await pay(order)
  db.save(order)
  helper()
}

const helper = () => def()
export const LIMIT = 5
export const users = pgTable('users', { id: text('id') })

export class Service extends Base {
  private secret() {
    return this.run(helper)
  }
  run = async () => {
    new Order()
  }
}
interface Shape { size: number }
app.get('/users/:id', handle)
router.post('/users', async (request) => create(request))
cache.get('/not-a-route', handle)
`
  const read = readCode('src/a.ts', code)

  it('has its symbols with their lines, and what is exported', async () => {
    expect(symbolsOf(await read)).toEqual([
      '+ function handle 7-11',
      '- constant helper 13-13'.replace('constant', 'function'),
      '+ constant LIMIT 14-14',
      '+ table users 15-15',
      '+ class Service 17-24',
      '- method Service.secret 18-20',
      '+ method Service.run 21-23',
      '- type Shape 25-25',
    ])
  })

  it('has signatures without the body', async () => {
    const { symbols } = await read
    expect(symbols[0]!.signature).toBe('export async function handle(order: Order): Promise<void>')
    expect(symbols[4]!.signature).toBe('export class Service extends Base')
    expect(symbols[5]!.signature).toBe('private secret()')
  })

  it('has its imports and what it passes on', async () => {
    const { imports, reexports } = (await read).facts
    expect(imports).toEqual([
      {
        from: './payments.js',
        names: [
          { name: 'default', as: 'def' },
          { name: 'charge', as: 'pay' },
          { name: 'Order', as: 'Order' },
        ],
      },
      { from: '@acme/db', names: [{ name: '*', as: 'db' }] },
    ])
    expect(reexports).toEqual([
      { from: './retry.js', name: 'retry', as: 'again' },
      { from: './types.js', name: '*', as: '*' },
    ])
  })

  it('has its calls with the symbol they are in', async () => {
    const { calls } = (await read).facts
    expect(calls).toContainEqual({ name: 'pay', on: null, at: 0 })
    expect(calls).toContainEqual({ name: 'save', on: 'db', at: 0 })
    expect(calls).toContainEqual({ name: 'def', on: null, at: 1 })
    expect(calls).toContainEqual({ name: 'run', on: 'this', at: 5 })
    expect(calls).toContainEqual({ name: 'Order', on: null, at: 6 })
  })

  it('has routes, but not everything with a path', async () => {
    expect((await read).facts.routes).toEqual([
      { method: 'GET', path: '/users/:id', handlers: ['handle'], at: null },
      { method: 'POST', path: '/users', handlers: ['create'], at: null },
    ])
  })
})

it('reads a component and what it shows', async () => {
  const read = await readCode('Page.tsx', 'export default function Page() {\n  return <Card><Row id="1" /></Card>\n}\n')
  expect(symbolsOf(read)).toEqual(['+ component Page 1-3'])
  expect(read.facts.calls.map(({ name }) => name)).toEqual(['Card', 'Row'])
  expect(read.facts.reexports).toEqual([{ from: '', name: 'Page', as: 'default' }])
})

it('reads JavaScript with require', async () => {
  const read = await readCode(
    'a.cjs',
    "const fs = require('fs')\nconst { a, b: c } = require('./b')\nmodule.exports = { a }\n",
  )
  expect(read.symbols).toEqual([])
  expect(read.facts.imports).toEqual([
    { from: 'fs', names: [{ name: '*', as: 'fs' }] },
    {
      from: './b',
      names: [
        { name: 'a', as: 'a' },
        { name: 'b', as: 'c' },
      ],
    },
  ])
})

it('reads Python', async () => {
  const read = await readCode(
    'app/routes.py',
    `import app.db.tables as tables
from .service import charge, retry as again
from app import *

LIMIT = 5
users = Table("users", metadata)

@router.post("/payments")
async def pay(order: Order) -> None:
    from app.late import thing
    await charge(order)
    tables.save(order)

@app.route("/old", methods=["PUT", "POST"])
def old(): ...

class Service(Base):
    """Text."""
    def _run(self):
        self.stop()
    @property
    def stop(self): ...

class User(Base):
    __tablename__ = "users"
`,
  )
  expect(symbolsOf(read)).toEqual([
    '+ constant LIMIT 5-5',
    '+ table users 6-6',
    '+ function pay 8-12',
    '+ function old 14-15',
    '+ class Service 17-22',
    '- method Service._run 19-20',
    '+ method Service.stop 21-22',
    '+ table User 24-25',
  ])
  expect(read.facts.imports).toEqual([
    { from: 'app.db.tables', names: [{ name: '*', as: 'tables' }] },
    {
      from: '.service',
      names: [
        { name: 'charge', as: 'charge' },
        { name: 'retry', as: 'again' },
      ],
    },
    { from: 'app', names: [] },
    { from: 'app.late', names: [{ name: 'thing', as: 'thing' }] },
  ])
  expect(read.facts.reexports).toEqual([{ from: 'app', name: '*', as: '*' }])
  expect(read.facts.routes).toEqual([
    { method: 'POST', path: '/payments', handlers: ['pay'], at: 2 },
    { method: 'PUT', path: '/old', handlers: ['old'], at: 3 },
    { method: 'POST', path: '/old', handlers: ['old'], at: 3 },
  ])
  expect(read.facts.calls).toContainEqual({ name: 'stop', on: 'this', at: 5 })
  expect(read.facts.calls).toContainEqual({ name: 'save', on: 'tables', at: 2 })
})

it('finds the tables of SQL', async () => {
  const read = await readCode(
    'a.sql',
    '-- users\nCREATE TABLE "users" (\n  id int\n);\ncreate table if not exists public.orders (id int);\nselect 1;\n',
  )
  expect(symbolsOf(read)).toEqual(['+ table users 2-4', '+ table orders 5-5'])
})

describe('a file that is not as it should be', () => {
  it('is read as far as possible after a mistake', async () => {
    const read = await readCode('a.ts', 'export function good() {}\nconst = = {\n')
    expect(read.problem).toBe('syntax_error')
    expect(symbolsOf(read)).toContain('+ function good 1-1')
  })

  it('is only cut into pieces when it is too large', async () => {
    const read = await readCode('a.ts', 'const a = 1\n'.repeat(CODE_PARSE_MAX_BYTES / 12 + 1))
    expect(read).toMatchObject({ problem: 'too_large', symbols: [] })
    expect(read.pieces.length).toBeGreaterThan(10)
  })

  it('does not break the reader, however deep it is nested', async () => {
    const deep = await readCode('deep.ts', `const a = ${'['.repeat(60_000)}${']'.repeat(60_000)}`)
    expect(deep.problem).toBe('failed')
    expect(deep.pieces).toEqual([{ startLine: 1, endLine: 1 }])
    expect((await readCode('b.ts', 'const b = 1')).problem).toBeNull()
  }, 20_000)

  it('can be empty', async () => {
    for (const text of ['', '\n\n']) expect((await readCode('a.ts', text)).pieces).toEqual([])
  })
})

describe('pieces', () => {
  const body = (n: number) => Array.from({ length: n }, (_, i) => `  const value${i} = compute(${i})`).join('\n')
  const line = (text: string, wanted: string) => text.slice(0, text.indexOf(wanted)).split('\n').length

  it('start where something begins', async () => {
    const text = `function one() {\n${body(40)}\n}\n\nfunction two() {\n${body(40)}\n}\n`
    const { pieces } = await readCode('a.ts', text)
    expect(pieces).toEqual([
      { startLine: 1, endLine: 42 },
      { startLine: line(text, 'function two'), endLine: 85 },
    ])
  })

  it.each(['a.ts', 'a.md'])('have every line of %s once, and are not too long', async (path) => {
    const text = `function big() {\n${body(500)}\n}\n`
    const { pieces } = await readCode(path, text)
    const lines = text.split('\n')
    let next = 1
    for (const { startLine, endLine } of pieces) {
      expect(startLine).toBe(next)
      next = endLine + 1
      expect(
        lines
          .slice(startLine - 1, endLine)
          .join('')
          .replace(/\s/g, '').length,
      ).toBeLessThanOrEqual(2_000)
    }
    expect(next).toBe(lines.length)
  })
})
