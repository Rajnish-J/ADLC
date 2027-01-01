import { readFile, writeFile } from 'node:fs/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { editor as typing, openDocument, workspace } from '../testing/vscode.js'
import type { Disk } from './changes.js'
import { vscodeEditor } from './editor.js'
import { AgentFolder } from './paths.js'
import { fileTools } from './tools/files.js'

let folder: TempFolder
let disk: Disk
beforeEach(async () => {
  folder = await tempFolder()
  disk = { folder: await AgentFolder.open(folder.root), editor: vscodeEditor }
})
afterEach(async () => {
  workspace.textDocuments.length = 0
  typing.write = (text) => text
  vi.clearAllMocks()
  await folder.remove()
})

const signal = new AbortController().signal
async function run(name: string, input: object) {
  const tool = fileTools(disk).find((one) => one.name === name)!
  return (await tool.prepare(tool.input.parse(input), signal)).run(signal)
}

it('changes a file in one edit of VS Code, and saves it', async () => {
  await folder.write('a.txt', 'one\ntwo\n')
  await folder.write('b.txt', 'b\n')
  const patch =
    '--- a/a.txt\n+++ b/a.txt\n@@ -2 +2 @@\n-two\n+three\n' +
    '--- a/b.txt\n+++ /dev/null\n@@ -1 +0,0 @@\n-b\n' +
    '--- /dev/null\n+++ b/c/d.txt\n@@ -0,0 +1 @@\n+d\n'
  await run('apply_patch', { patch })
  expect(workspace.applyEdit).toHaveBeenCalledTimes(1)
  expect([await folder.read('a.txt'), folder.exists('b.txt'), await folder.read('c/d.txt')]).toEqual([
    'one\nthree\n',
    false,
    'd\n',
  ])
  expect(workspace.textDocuments.every(({ isDirty }) => !isDirty)).toBe(true)
})

it('works on what the person typed and did not save', async () => {
  await folder.write('a.txt', 'one\n')
  const document = await openDocument(folder.at('a.txt'))
  document.change('one\ntyped\n')
  expect(await run('read_file', { path: 'a.txt' })).toContain('2\ttyped')
  await run('edit_file', { path: 'a.txt', old_string: 'one', new_string: 'two' })
  expect(await folder.read('a.txt')).toBe('two\ntyped\n')
})

it('keeps the encoding', async () => {
  const files = { 'old.txt': Buffer.from([0xfc, 0x0a]), 'wide.txt': Buffer.from('\ufeff\u00fc\n', 'utf16le') }
  for (const [name, bytes] of Object.entries(files)) {
    await writeFile(folder.at(name), bytes)
    await run('edit_file', { path: name, old_string: '\u00fc', new_string: '\u00e4' })
  }
  expect(await readFile(folder.at('old.txt'))).toEqual(Buffer.from([0xe4, 0x0a]))
  expect(await readFile(folder.at('wide.txt'))).toEqual(Buffer.from('\ufeff\u00e4\n', 'utf16le'))
})

it('does not let the editor change the line ends of a file that has both', async () => {
  await folder.write('a.txt', 'a\r\nb\nc\n')
  await run('edit_file', { path: 'a.txt', old_string: 'b', new_string: 'x' })
  expect(workspace.applyEdit).not.toHaveBeenCalled()
  expect(await folder.read('a.txt')).toBe('a\r\nx\nc\n')
})

it('tells when saving changed more, such as the format', async () => {
  await folder.write('a.txt', 'a\n')
  typing.write = (text) => text.toUpperCase()
  const said = await run('edit_file', { path: 'a.txt', old_string: 'a', new_string: 'b' })
  expect(said).toContain('The editor changed more when it saved a.txt')
  expect(await folder.read('a.txt')).toBe('B\n')
})

it('moves a file', async () => {
  await folder.write('a.txt', 'a')
  await run('move_file', { from: 'a.txt', to: 'd/b.txt' })
  expect(await folder.read('d/b.txt')).toBe('a')
})

it('says so when VS Code refuses', async () => {
  await folder.write('a.txt', 'a')
  workspace.applyEdit.mockResolvedValueOnce(false)
  await expect(run('edit_file', { path: 'a.txt', old_string: 'a', new_string: 'b' })).rejects.toThrow(
    'No file was changed',
  )
  expect(await folder.read('a.txt')).toBe('a')
})
