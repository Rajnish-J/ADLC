import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../../testing/folder.js'
import { plainEditor } from '../../testing/plainEditor.js'
import { CodeReader } from '../code.js'
import { AgentFolder } from '../paths.js'
import { ToolError } from '../tool.js'
import { codeTools } from './code.js'

const PYTHON = `"""About the module."""

import os
from app.core.helper import X


def top_level(a: int, b: str = "x") -> bool:
    """Does a thing."""
    return bool(a)


class Widget:
    # This comment explains render.
    @property
    def render(self) -> str:
        return "widget"

    async def refresh(self) -> None:
        top_level(1)
`
const SCRIPT = `import React from "react"
import { X as Y } from './deep/local.js'
export { other } from '@demo/shared'

// Says hello.
export function greet(name: string) {
  const tricky = "a } brace" // and a }
  return \`hello \${name} \${tricky}\`
}

export class Panel {
  open(): void {
    greet('x')
  }
}
export interface Shape { kind: string }
`
const GO = `package main

import (
	"fmt"
	"example.com/app/store"
)

// Run starts it.
func (s *Server) Run(port int) error {
	if port == 0 {
		return nil
	}
	return fmt.Errorf("x")
}

type Server struct {
	port int
}
`

let folder: TempFolder
let editor: ReturnType<typeof plainEditor>
let reader: CodeReader
beforeEach(async () => {
  folder = await tempFolder()
  editor = plainEditor()
  reader = new CodeReader({ folder: await AgentFolder.open(folder.root), editor }, async () => null)
  await folder.write('sample.py', PYTHON)
  await folder.write('src/sample.ts', SCRIPT)
  await folder.write('main.go', GO)
  await folder.write('app/core/helper.py', 'X = 1\n')
  await folder.write('src/deep/local.ts', 'export const X = 1\n')
  await folder.write('shared/package.json', '{ "name": "@demo/shared", "main": "./dist/index.js" }')
  await folder.write('shared/src/index.ts', 'export const other = 2\n')
})
afterEach(() => folder.remove())

async function run(name: string, input: object, signal = new AbortController().signal) {
  const tool = codeTools(reader).find((one) => one.name === name)!
  expect(tool.changes).toBe(false)
  const call = await tool.prepare(tool.input.parse(input), signal)
  expect(call.question).toBeUndefined()
  return call.run(signal)
}
const text = (name: string, input: object) => run(name, input)

describe('code_outline', () => {
  it('lists what Python declares, with lines and classes', async () => {
    expect((await text('code_outline', { path: 'sample.py' })).split('\n')).toEqual([
      'sample.py (python, 19 lines)',
      '7-9 exported function top_level: def top_level(a: int, b: str = "x") -> bool:',
      '12-19 exported class Widget: class Widget: # This comment explains render.',
      '14-16 exported method Widget.render: @property def render(self) -> str:',
      '18-19 exported method Widget.refresh: async def refresh(self) -> None:',
    ])
  })

  it('lists what TypeScript and SQL declare', async () => {
    await folder.write('db/first.sql', 'create table users (\n  id int\n);\n')
    const script = await text('code_outline', { path: 'src/sample.ts' })
    expect(script).toContain('6-9 exported function greet:')
    expect(script).toContain('12-14 exported method Panel.open: open(): void')
    expect(script).toContain('type Shape')
    expect(script).not.toContain('text search')
    expect(await text('code_outline', { path: 'db/first.sql' })).toContain('1-3 exported table users')
  })

  it('says for other languages that it comes from a text search', async () => {
    const found = await text('code_outline', { path: 'main.go' })
    expect(found).toContain('9-14 func Run: func (s *Server) Run(port int) error {')
    expect(found).toContain('16-18 type Server')
    expect(found).toContain('There is no parser for this language. This comes from a text search')
  })

  it('still gives what can be read of a file with a syntax error', async () => {
    await folder.write('broken.py', 'def good():\n    return 1\n\n\ndef oops(\n')
    const found = await text('code_outline', { path: 'broken.py' })
    expect(found).toContain('1-2 exported function good')
    expect(found).toContain('broken.py has a syntax error')
  })

  it('falls back to the text when a file is too large for the parser', async () => {
    await folder.write('large.ts', `export function big() {\n}\n${'// filler\n'.repeat(30_000)}`)
    const found = await text('code_outline', { path: 'large.ts' })
    expect(found).toContain('1-2 function big')
    expect(found).toContain('too large for the parser. This comes from a text search')
  })

  it('reads what the person typed and did not save', async () => {
    editor.unsavedTexts.set(folder.at('sample.py'), 'def typed(): pass\n')
    expect(await text('code_outline', { path: 'sample.py' })).toContain('function typed')
  })

  it('goes through the guard', async () => {
    await folder.write('.env', 'A=1')
    await expect(text('code_outline', { path: '../outside.py' })).rejects.toThrow(ToolError)
    await expect(text('code_outline', { path: '.env' })).rejects.toThrow('secrets')
    await expect(text('read_symbol', { path: '.git/config', symbol: 'x' })).rejects.toThrow(ToolError)
    await expect(text('find_references', { path: '..', symbol: 'x' })).rejects.toThrow(ToolError)
  })
})

describe('read_symbol', () => {
  it('gives the decorators and the comment above', async () => {
    expect((await text('read_symbol', { path: 'sample.py', symbol: 'Widget.render' })).split('\n')).toEqual([
      'sample.py:13-16 method Widget.render',
      '13\t    # This comment explains render.',
      '14\t    @property',
      '15\t    def render(self) -> str:',
      '16\t        return "widget"',
    ])
  })

  it('takes the name of a method alone, and is not misled by braces in strings', async () => {
    expect(await text('read_symbol', { path: 'src/sample.ts', symbol: 'open' })).toContain('12\t  open(): void {')
    const found = await text('read_symbol', { path: 'src/sample.ts', symbol: 'greet' })
    expect(found).toContain('src/sample.ts:5-9 function greet')
    expect(found).toContain('9\t}')
  })

  it('says what there is instead', async () => {
    await expect(text('read_symbol', { path: 'sample.py', symbol: 'top_leval' })).rejects.toThrow(
      /It has: top_level, W/,
    )
  })

  it('reads other languages by their indentation', async () => {
    const found = await text('read_symbol', { path: 'main.go', symbol: 'Run' })
    expect(found).toContain('main.go:8-14 func Run')
    expect(found).toContain('text search')
  })

  it('cuts what is too long and says where to go on', async () => {
    await folder.write('long.py', `def long():\n${`    print("${'x'.repeat(80)}")\n`.repeat(1_000)}`)
    const found = await text('read_symbol', { path: 'long.py', symbol: 'long' })
    expect(found.length).toBeLessThan(41_000)
    expect(found).toMatch(/Go on with read_file from line \d+/)
  })
})

describe('find_definition', () => {
  it('finds the declaration and no call', async () => {
    const found = await text('find_definition', { symbol: 'top_level' })
    expect(found).toBe('sample.py:7-9 exported function top_level: def top_level(a: int, b: str = "x") -> bool:')
  })

  it('finds methods with and without their class, and says when the text was searched', async () => {
    expect(await text('find_definition', { symbol: 'Widget.refresh' })).toContain('sample.py:18-19')
    expect(await text('find_definition', { symbol: 'refresh' })).toContain('sample.py:18-19')
    expect(await text('find_definition', { symbol: 'Server' })).toMatch(/main\.go:16-18 type Server[^]*text search/)
  })

  it('goes on after a file that cannot be read, and sees a file that changed', async () => {
    await folder.write('broken.py', 'def top_level(\n')
    expect(await text('find_definition', { symbol: 'top_level' })).toMatch(
      /^sample\.py:7-9 [^]*syntax error in broken\.py/,
    )
    await folder.write('sample.py', `\n\n${PYTHON}`)
    expect(await text('find_definition', { symbol: 'top_level' })).toContain('sample.py:9-11')
  })

  it('says when there is none', async () => {
    expect(await text('find_definition', { symbol: 'nothing_here' })).toContain('No declaration of nothing_here')
    expect(await text('find_definition', { symbol: 'greet', path: 'app' })).toContain('was found in app')
  })

  it('stops when it has to', async () => {
    const stop = new AbortController()
    stop.abort(new Error('stopped'))
    await expect(run('find_definition', { symbol: 'greet' }, stop.signal)).rejects.toThrow('stopped')
  })
})

describe('find_references', () => {
  it('says what each line does, and where it is', async () => {
    await folder.write('user.py', 'from sample import top_level\n\nhandler = top_level\n')
    expect((await text('find_references', { symbol: 'top_level' })).split('\n')).toEqual([
      'sample.py:7 declares: def top_level(a: int, b: str = "x") -> bool:',
      'sample.py:19 calls in Widget.refresh: top_level(1)',
      'user.py:1 imports: from sample import top_level',
      'user.py:3 mentions in handler: handler = top_level',
      '',
      '(Found by the name in the text. Something else with the same name is listed too.)',
    ])
  })

  it('takes whole words only, and has a limit', async () => {
    await folder.write('many.ts', 'greeting()\n$greet()\n' + 'greet()\n'.repeat(20))
    const found = await text('find_references', { symbol: 'greet', path: 'many.ts', limit: 3 })
    expect(found.split('\n').slice(0, 3)).toEqual([
      'many.ts:3 calls: greet()',
      'many.ts:4 calls: greet()',
      'many.ts:5 calls: greet()',
    ])
    expect(found).toContain('Only the first 3')
  })
})

describe('list_imports', () => {
  it('parts files of the project from packages', async () => {
    expect((await text('list_imports', { path: 'src/sample.ts' })).split('\n')).toEqual([
      'From this project:',
      'src/sample.ts:2 ./deep/local.js -> src/deep/local.ts (X as Y)',
      'src/sample.ts:3 @demo/shared -> shared/src/index.ts (other)',
      '',
      'From outside, or not found:',
      'src/sample.ts:1 react (default as React)',
    ])
    const [inside, outside] = (await text('list_imports', { path: 'sample.py' })).split('From outside')
    expect(inside).toContain('sample.py:4 app.core.helper -> app/core/helper.py (X)')
    expect(outside).toContain('sample.py:3 os')
  })

  it('searches the text of other languages', async () => {
    const found = await text('list_imports', { path: 'main.go' })
    expect(found).toContain('main.go:5 "example.com/app/store"')
    expect(found).toContain('text search')
  })
})

describe('find_importers', () => {
  it('finds who imports a file, however it is written', async () => {
    await folder.write('src/deep/near.ts', "const { X } = require('./local')\n")
    await folder.write('tables.py', 'from app.core import helper\n')
    expect(await text('find_importers', { module: 'src/deep/local.ts' })).toBe(
      "src/deep/near.ts:1 const { X } = require('./local')\nsrc/sample.ts:2 import { X as Y } from './deep/local.js'",
    )
    expect(await text('find_importers', { module: 'app/core/helper.py' })).toBe(
      'sample.py:4 from app.core.helper import X\ntables.py:1 from app.core import helper',
    )
  })

  it('finds who imports a package or a module by its name', async () => {
    expect(await text('find_importers', { module: 'react' })).toBe('src/sample.ts:1 import React from "react"')
    expect(await text('find_importers', { module: 'app.core' })).toContain('sample.py:4')
    expect(await text('find_importers', { module: 'example.com/app/store' })).toMatch(/main\.go:5[^]*text search/)
  })

  it('says when nobody does', async () => {
    expect(await text('find_importers', { module: 'src/sample.ts' })).toBe('Nothing imports src/sample.ts.')
  })
})
