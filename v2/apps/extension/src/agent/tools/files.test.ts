import { readFile, writeFile } from 'node:fs/promises'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../../testing/folder.js'
import { plainEditor } from '../../testing/plainEditor.js'
import { FILE_MAX_BYTES } from '../changes.js'
import { AgentFolder } from '../paths.js'
import type { AgentTool, PreparedCall } from '../tool.js'
import { fileTools, READ_MAX_CHARS } from './files.js'

let folder: TempFolder
let editor: ReturnType<typeof plainEditor>
let tools: Map<string, AgentTool>
let forbidden: string | null
beforeEach(async () => {
  folder = await tempFolder()
  editor = plainEditor()
  forbidden = null
  const forbids = (path: string) => (path === forbidden ? 'A rule forbids this.' : null)
  const disk = { folder: await AgentFolder.open(folder.root), editor, forbids }
  tools = new Map(fileTools(disk).map((tool) => [tool.name, tool]))
})
afterEach(() => folder.remove())

const signal = new AbortController().signal
const prepare = (name: string, input: object): Promise<PreparedCall> => {
  const tool = tools.get(name)!
  return tool.prepare(tool.input.parse(input), signal)
}
const run = async (name: string, input: object) => (await prepare(name, input)).run(signal)

it('asks before every change, and never before reading', async () => {
  expect([...tools.values()].filter(({ changes }) => !changes).map(({ name }) => name)).toEqual([
    'read_file',
    'list_directory',
    'file_exists',
    'diff_files',
  ])
  await folder.write('a.txt', 'a\n')
  const calls: [string, object][] = [
    ['write_file', { path: 'n.txt', content: 'n' }],
    ['edit_file', { path: 'a.txt', old_string: 'a', new_string: 'b' }],
    ['multi_edit', { path: 'a.txt', edits: [{ old_string: 'a', new_string: 'b' }] }],
    ['apply_patch', { patch: '--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-a\n+b\n' }],
    ['move_file', { from: 'a.txt', to: 'b.txt' }],
    ['copy_file', { from: 'a.txt', to: 'b.txt' }],
    ['delete_file', { path: 'a.txt' }],
    ['make_directory', { path: 'd' }],
  ]
  for (const [name, input] of calls) expect((await prepare(name, input)).question, name).toBeDefined()
  expect(calls).toHaveLength(tools.size - 4)
  // Nothing happened so far.
  expect([await folder.read('a.txt'), folder.exists('n.txt'), folder.exists('d')]).toEqual(['a\n', false, false])
})

it.each(['../x', '.git/config', '.env', 'C:\\x'])('lets no tool near %s', async (path) => {
  await folder.write('a.txt', 'a')
  const calls: [string, object][] = [
    ['read_file', { path }],
    ['list_directory', { path }],
    ['file_exists', { path }],
    ['diff_files', { path_a: 'a.txt', path_b: path }],
    ['write_file', { path, content: '' }],
    ['edit_file', { path, old_string: 'a', new_string: 'b' }],
    ['multi_edit', { path, edits: [{ old_string: 'a', new_string: 'b' }] }],
    ['apply_patch', { patch: `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+b\n` }],
    ['move_file', { from: 'a.txt', to: path }],
    ['move_file', { from: path, to: 'b.txt' }],
    ['copy_file', { from: path, to: 'b.txt' }],
    ['copy_file', { from: 'a.txt', to: path }],
    ['delete_file', { path }],
    ['make_directory', { path }],
  ]
  for (const [name, input] of calls) await expect(prepare(name, input), name).rejects.toThrow('is refused')
})

describe('reading', () => {
  it('numbers the lines, and gives the ones that were asked for', async () => {
    await folder.write('a.txt', 'one\r\ntwo\r\nthree')
    expect(await run('read_file', { path: 'a.txt' })).toBe('1\tone\n2\ttwo\n3\tthree')
    expect(await run('read_file', { path: 'a.txt', start_line: 2, end_line: 2 })).toBe('2\ttwo\n\n(Lines 2 to 2 of 3.)')
    await expect(run('read_file', { path: 'a.txt', start_line: 9 })).rejects.toThrow('only 3 lines')
  })

  it('gives a long file in parts, and names the limit', async () => {
    await folder.write('long.txt', `${'x'.repeat(99)}\n`.repeat(1_000))
    const text = await run('read_file', { path: 'long.txt' })
    expect(text.length).toBeLessThan(READ_MAX_CHARS + 200)
    const last = Number(/Lines 1 to (\d+) of 1000/.exec(text)![1])
    expect(await run('read_file', { path: 'long.txt', start_line: last + 1 })).toContain(`${last + 1}\tx`)
  })

  it('refuses a file that is too large or no text', async () => {
    await writeFile(folder.at('big.txt'), 'x'.repeat(FILE_MAX_BYTES + 1))
    await writeFile(folder.at('a.png'), Buffer.from([1, 0, 2]))
    await expect(run('read_file', { path: 'big.txt' })).rejects.toThrow(`over ${FILE_MAX_BYTES} bytes`)
    await expect(run('read_file', { path: 'a.png' })).rejects.toThrow('is no text')
    await expect(run('read_file', { path: 'gone.txt' })).rejects.toThrow('There is no file gone.txt')
  })

  it('shows what the person typed and did not save', async () => {
    await folder.write('a.txt', 'old')
    editor.unsavedTexts.set(folder.at('a.txt'), 'new')
    expect(await run('read_file', { path: 'a.txt' })).toBe(
      '1\tnew\n\n(This is what the editor has. It is not saved yet.)',
    )
  })

  it('lists a folder, and says what the agent may not see', async () => {
    await folder.write('src/a.ts', 'a')
    await folder.write('.env', 'KEY=value')
    await folder.write('.git/config', '')
    await folder.write('README.md', 'Hello')
    expect(await run('list_directory', {})).toBe('src/\n.env (not for you)\nREADME.md (5 bytes)')
    await expect(run('list_directory', { path: 'README.md' })).rejects.toThrow('is no folder')
  })

  it('compares files without minding the line ends', async () => {
    await folder.write('a.txt', 'one\ntwo\n')
    await folder.write('b.txt', 'one\r\ntwo\r\n')
    await folder.write('c.txt', 'one\n2\n')
    expect(await run('diff_files', { path_a: 'a.txt', path_b: 'b.txt' })).toBe('The files have the same text.')
    expect(await run('diff_files', { path_a: 'a.txt', path_b: 'c.txt' })).toContain('-two\n+2')
  })

  it('says what is there', async () => {
    await folder.write('src/a.ts', 'ab')
    expect(await run('file_exists', { path: 'src/a.ts' })).toBe('src/a.ts is a file of 2 bytes.')
    expect(await run('file_exists', { path: 'src' })).toBe('src is a folder.')
    expect(await run('file_exists', { path: 'src/b.ts' })).toBe('src/b.ts does not exist.')
  })
})

describe('writing', () => {
  it('makes a file with its folders, and shows it first', async () => {
    const call = await prepare('write_file', { path: 'src/new/a.ts', content: 'a\n' })
    expect(call.question).toEqual({
      kind: 'files',
      title: 'Make src/new/a.ts?',
      files: [{ path: 'src/new/a.ts', before: null, after: 'a\n' }],
    })
    await call.run(signal)
    expect(await folder.read('src/new/a.ts')).toBe('a\n')
  })

  it('keeps the line ends and the encoding of the file that it replaces', async () => {
    await writeFile(folder.at('a.txt'), Buffer.from('\ufeffone\r\ntwo\r\n'))
    await run('write_file', { path: 'a.txt', content: 'one\nthree\n' })
    expect(await readFile(folder.at('a.txt'))).toEqual(Buffer.from('\ufeffone\r\nthree\r\n'))
    await writeFile(folder.at('old.txt'), Buffer.from([0xfc, 0x0a]))
    await run('edit_file', { path: 'old.txt', old_string: '\u00fc', new_string: '\u00e4' })
    expect(await readFile(folder.at('old.txt'))).toEqual(Buffer.from([0xe4, 0x0a]))
    await expect(prepare('edit_file', { path: 'old.txt', old_string: '\u00e4', new_string: '\u4e2d' })).rejects.toThrow(
      'no place for some of the new characters',
    )
  })

  it('does nothing when the file changed after the question', async () => {
    await folder.write('a.txt', 'one')
    const call = await prepare('write_file', { path: 'a.txt', content: 'two' })
    await folder.write('a.txt', 'typed meanwhile')
    await expect(call.run(signal)).rejects.toThrow('was changed meanwhile')
    expect(await folder.read('a.txt')).toBe('typed meanwhile')
    const fresh = await prepare('write_file', { path: 'b.txt', content: 'two' })
    await folder.write('b.txt', 'made meanwhile')
    await expect(fresh.run(signal)).rejects.toThrow('was changed meanwhile')
  })

  it('says so when it also saves what the person typed', async () => {
    await folder.write('a.txt', 'one\n')
    editor.unsavedTexts.set(folder.at('a.txt'), 'one\ntyped\n')
    const call = await prepare('edit_file', { path: 'a.txt', old_string: 'one', new_string: 'two' })
    expect(call.question!.title).toContain('Your changes of a.txt that are not saved yet are saved with it.')
    await call.run(signal)
    expect(await folder.read('a.txt')).toBe('two\ntyped\n')
  })

  it('obeys the rules of the project before it asks', async () => {
    await folder.write('a.txt', 'one')
    forbidden = 'a.txt'
    await expect(prepare('write_file', { path: 'a.txt', content: 'two' })).rejects.toThrow('A rule forbids this.')
    await expect(prepare('delete_file', { path: 'a.txt' })).rejects.toThrow('A rule forbids this.')
    await expect(prepare('move_file', { from: 'a.txt', to: 'b.txt' })).rejects.toThrow('A rule forbids this.')
    await folder.write('b.txt', 'b')
    await expect(prepare('copy_file', { from: 'b.txt', to: 'a.txt', overwrite: true })).rejects.toThrow('A rule')
  })
})

describe('edits', () => {
  it('are refused with the number of places', async () => {
    await folder.write('a.txt', 'x\ny\nx\n')
    await expect(prepare('edit_file', { path: 'a.txt', old_string: 'x', new_string: 'z' })).rejects.toThrow('2 places')
  })

  it('see what the ones before them changed', async () => {
    await folder.write('a.txt', 'one two')
    const edits = [
      { old_string: 'one', new_string: 'three' },
      { old_string: 'three two', new_string: 'four' },
    ]
    await run('multi_edit', { path: 'a.txt', edits })
    expect(await folder.read('a.txt')).toBe('four')
  })

  it('all stay away when one does not fit', async () => {
    await folder.write('a.txt', 'one two')
    const edits = [
      { old_string: 'one', new_string: 'x' },
      { old_string: 'nine', new_string: 'y' },
    ]
    await expect(prepare('multi_edit', { path: 'a.txt', edits })).rejects.toThrow(/Edit 2 of 2[\s\S]+not found/)
    expect(await folder.read('a.txt')).toBe('one two')
  })

  it('keep a file with both kinds of line ends as it is', async () => {
    await folder.write('a.txt', 'a\r\nb\nc\r\n')
    await run('edit_file', { path: 'a.txt', old_string: 'c', new_string: 'x\ny' })
    expect(await folder.read('a.txt')).toBe('a\r\nb\nx\r\ny\r\n')
    expect(editor.applied[0]).toMatchObject([{ isExact: true }])
  })
})

describe('a patch', () => {
  const change = (path: string, from: string, to: string) =>
    `--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-${from}\n+${to}\n`

  it('changes, makes, moves and deletes files together', async () => {
    await folder.write('a.txt', 'a\n')
    await folder.write('old.txt', 'o\n')
    await folder.write('name.txt', 'n\n')
    const patch =
      change('a.txt', 'a', 'b') +
      '--- /dev/null\n+++ b/dir/new.txt\n@@ -0,0 +1 @@\n+n\n' +
      '--- a/old.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-o\n' +
      '--- a/name.txt\n+++ b/renamed.txt\n@@ -1 +1 @@\n-n\n+m\n'
    const call = await prepare('apply_patch', { patch })
    expect(call.question).toMatchObject({ title: 'Patch 5 files?' })
    expect(await call.run(signal)).toContain('- old.txt: deleted')
    expect(await Promise.all(['a.txt', 'dir/new.txt', 'renamed.txt'].map(folder.read))).toEqual(['b\n', 'n\n', 'm\n'])
    expect([folder.exists('old.txt'), folder.exists('name.txt')]).toEqual([false, false])
  })

  it('changes nothing when one part does not fit, and says which and why', async () => {
    await folder.write('a.txt', 'a\n')
    await folder.write('b.txt', 'b\n')
    const patch = change('a.txt', 'a', 'x') + change('b.txt', 'other', 'y')
    await expect(prepare('apply_patch', { patch })).rejects.toThrow(
      /Hunk 1 of b\.txt.*"other".*"b"[\s\S]*Nothing was changed/,
    )
    expect(await folder.read('a.txt')).toBe('a\n')
  })

  it('puts everything back when the editor fails in the middle', async () => {
    await folder.write('a.txt', 'a\n')
    await folder.write('b.txt', 'b\n')
    await folder.write('c.txt', 'c\n')
    const patch =
      '--- a/a.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n' +
      '--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+n\n' +
      change('b.txt', 'b', 'x') +
      change('c.txt', 'c', 'y')
    editor.failAt = 3
    await expect(run('apply_patch', { patch })).rejects.toThrow('No file was changed')
    expect(await Promise.all(['a.txt', 'b.txt', 'c.txt'].map(folder.read))).toEqual(['a\n', 'b\n', 'c\n'])
    expect(folder.exists('new.txt')).toBe(false)
  })

  it.each([
    ['makes a file that is there', '--- /dev/null\n+++ b/a.txt\n@@ -0,0 +1 @@\n+n\n', 'there already'],
    ['changes a file that is not there', change('gone.txt', 'a', 'b'), 'There is no file gone.txt'],
    [
      'deletes a file it does not know',
      '--- a/a.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-a\n',
      'does not hold all of its text',
    ],
    ['has a file twice', change('a.txt', 'a', 'b') + change('./a.txt', 'a', 'c'), 'has a.txt twice'],
  ])('is refused when it %s', async (_what, patch, why) => {
    await folder.write('a.txt', 'a\nmore\n')
    await expect(prepare('apply_patch', { patch })).rejects.toThrow(why)
  })
})

describe('moving, copying and deleting', () => {
  it('moves any file, also one that is no text', async () => {
    const bytes = Buffer.from([1, 0, 2])
    await writeFile(folder.at('a.png'), bytes)
    await run('move_file', { from: 'a.png', to: 'img/b.png' })
    expect(await readFile(folder.at('img/b.png'))).toEqual(bytes)
    expect(folder.exists('a.png')).toBe(false)
  })

  it('replaces a file only when told to', async () => {
    await folder.write('a.txt', 'a')
    await folder.write('b.txt', 'b')
    for (const name of ['move_file', 'copy_file']) {
      await expect(prepare(name, { from: 'a.txt', to: 'b.txt' })).rejects.toThrow('Set overwrite')
    }
    await run('copy_file', { from: 'a.txt', to: 'b.txt', overwrite: true })
    expect(await folder.read('b.txt')).toBe('a')
  })

  it('copies the encoding too', async () => {
    await writeFile(folder.at('a.txt'), Buffer.from([0xfc]))
    await run('copy_file', { from: 'a.txt', to: 'b.txt' })
    expect(await readFile(folder.at('b.txt'))).toEqual(Buffer.from([0xfc]))
  })

  it('does not touch what the person has not saved', async () => {
    await folder.write('a.txt', 'a')
    await folder.write('b.txt', 'b')
    editor.unsavedTexts.set(folder.at('b.txt'), 'typed')
    await expect(prepare('delete_file', { path: 'b.txt' })).rejects.toThrow('not saved')
    await expect(prepare('move_file', { from: 'a.txt', to: 'b.txt', overwrite: true })).rejects.toThrow('not saved')
  })

  it('deletes one file, and no folder', async () => {
    await folder.write('d/a.txt', 'a')
    await expect(prepare('delete_file', { path: 'd' })).rejects.toThrow('is no file')
    const call = await prepare('delete_file', { path: 'd/a.txt' })
    expect(call.question).toMatchObject({ files: [{ before: 'a', after: null }] })
    await call.run(signal)
    expect(folder.exists('d/a.txt')).toBe(false)
  })

  it('makes a folder once', async () => {
    await run('make_directory', { path: 'a/b' })
    expect(folder.exists('a/b')).toBe(true)
    await expect(prepare('make_directory', { path: 'a/b' })).rejects.toThrow('there already')
  })
})
