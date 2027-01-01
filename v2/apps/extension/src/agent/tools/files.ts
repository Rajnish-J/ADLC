// The tools of the coding agent for files: read, write, edit, move, copy, delete, and changes in several places at once.
import { mkdir, readdir } from 'node:fs/promises'
import { createTwoFilesPatch } from 'diff'
import { z } from 'zod'
import {
  applyAll,
  assertAllowed,
  changeCall,
  FILE_MAX_BYTES,
  kindOf,
  readText,
  type Disk,
  type Planned,
} from '../changes.js'
import { isOpenPath, type Place } from '../paths.js'
import { parsePatch, patched, type FilePatch } from '../patch.js'
import { edited, fitted, linesOf } from '../text.js'
import { defineTool, ToolError, type AgentTool } from '../tool.js'

/** How much of a file one call gives. */
export const READ_MAX_CHARS = 40_000
const ENTRIES_MAX = 500
const EDITS_MAX = 100

const path = z.string().min(1).max(1_000).describe('From the open folder, such as src/app.ts.')
const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`

export const showDiff = (from: string, to: string, before: string, after: string) =>
  createTwoFilesPatch(from, to, before.replaceAll('\r\n', '\n'), after.replaceAll('\r\n', '\n'), '', '', { context: 3 })
    .split('\n')
    .filter((line) => !/^=+$/.test(line))
    .join('\n')

/** A file that must not be there yet, or may be replaced. */
async function target(disk: Disk, given: string, overwrite: boolean): Promise<Place & { exists: boolean }> {
  const place = await disk.folder.locateForChange(given)
  const found = await kindOf(place)
  if (found && found.kind !== 'file') throw new ToolError(`${place.path} is there already and is no file.`)
  if (found && !overwrite) {
    throw new ToolError(`${place.path} is there already. Set overwrite to replace it.`)
  }
  if (found && disk.editor.unsaved(place.full) !== null) {
    throw new ToolError(`${place.path} is changed in the editor and not saved. Ask the person to save it first.`)
  }
  return { ...place, exists: found !== null }
}

async function source(disk: Disk, given: string): Promise<Place> {
  const place = await disk.folder.locateForChange(given)
  const found = await kindOf(place)
  if (!found) throw new ToolError(`There is no file ${place.path}.`)
  if (found.kind !== 'file')
    throw new ToolError(`${place.path} is no file. Only single files can be moved, copied or deleted.`)
  return place
}

const readFile = (disk: Disk) =>
  defineTool({
    name: 'read_file',
    description: `Reads a text file. Each line comes after its number and a tab, which are not part of the file. Long files come in parts of up to ${READ_MAX_CHARS} characters: ask for the next lines with start_line.`,
    input: z.strictObject({
      path,
      start_line: z.int().min(1).optional().describe('The first line to read. 1 when left out.'),
      end_line: z.int().min(1).optional().describe('The last line to read.'),
    }),
    changes: false,
    async prepare({ path, start_line: start = 1, end_line }) {
      const place = await disk.folder.locate(path)
      return {
        label: `Read ${place.path || 'the folder'}`,
        async run() {
          const { text, isUnsaved } = await readText(disk, place)
          const lines = linesOf(text)
          if (lines.length === 0) return `${place.path} is empty.`
          if (start > lines.length) throw new ToolError(`${place.path} has only ${counted(lines.length, 'line')}.`)
          const last = Math.min(end_line ?? lines.length, lines.length)
          const shown: string[] = []
          let size = 0
          for (let at = start; at <= last; at++) {
            const line = `${at}\t${lines[at - 1]!.text}`
            size += line.length + 1
            if (size > READ_MAX_CHARS && shown.length > 0) break
            shown.push(line.slice(0, READ_MAX_CHARS))
          }
          const until = start + shown.length - 1
          const notes = [
            ...(isUnsaved ? ['This is what the editor has. It is not saved yet.'] : []),
            ...(until < lines.length || start > 1
              ? [
                  `Lines ${start} to ${until} of ${lines.length}.${until < last ? ' The rest did not fit: read on with start_line.' : ''}`,
                ]
              : []),
          ]
          return [...shown, ...(notes.length > 0 ? ['', `(${notes.join(' ')})`] : [])].join('\n')
        },
      }
    },
  })

const listDirectory = (disk: Disk) =>
  defineTool({
    name: 'list_directory',
    description: 'Lists the files and folders in one folder, with their sizes. Also those that git ignores.',
    input: z.strictObject({ path: path.optional().describe('The folder. The open folder when left out.') }),
    changes: false,
    async prepare({ path = '.' }) {
      const place = await disk.folder.locate(path)
      const name = place.path || 'the open folder'
      return {
        label: `List ${name}`,
        async run() {
          const found = await kindOf(place)
          if (!found) throw new ToolError(`There is no folder ${name}.`)
          if (found.kind !== 'folder') throw new ToolError(`${name} is no folder.`)
          const entries = (await readdir(place.full, { withFileTypes: true }))
            .filter((entry) => entry.name !== '.git')
            .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || (a.name < b.name ? -1 : 1))
          if (entries.length === 0) return `${name} is empty.`
          const lines = await Promise.all(
            entries.slice(0, ENTRIES_MAX).map(async (entry) => {
              if (entry.isSymbolicLink()) return `${entry.name} (a link, which is not followed)`
              if (!isOpenPath(entry.name)) return `${entry.name} (not for you)`
              if (entry.isDirectory()) return `${entry.name}/`
              const inside = { path: entry.name, full: `${place.full}/${entry.name}` }
              return `${entry.name} (${counted((await kindOf(inside))?.size ?? 0, 'byte')})`
            }),
          )
          const more = entries.length - lines.length
          return [...lines, ...(more > 0 ? [`(${more} more are not shown. The limit is ${ENTRIES_MAX}.)`] : [])].join(
            '\n',
          )
        },
      }
    },
  })

const fileExists = (disk: Disk) =>
  defineTool({
    name: 'file_exists',
    description: 'Says whether a path exists, and whether it is a file or a folder.',
    input: z.strictObject({ path }),
    changes: false,
    async prepare({ path }) {
      const place = await disk.folder.locate(path)
      return {
        label: `Look for ${place.path || 'the folder'}`,
        async run() {
          const found = await kindOf(place)
          if (!found) return `${place.path} does not exist.`
          return found.kind === 'file'
            ? `${place.path} is a file of ${counted(found.size, 'byte')}.`
            : `${place.path || 'The open folder'} is ${found.kind === 'folder' ? 'a folder' : 'no file and no folder'}.`
        },
      }
    },
  })

const diffFiles = (disk: Disk) =>
  defineTool({
    name: 'diff_files',
    description: 'Shows how two text files differ, as a unified diff. Other line ends are no difference.',
    input: z.strictObject({ path_a: path, path_b: path }),
    changes: false,
    async prepare({ path_a, path_b }) {
      const [a, b] = await Promise.all([disk.folder.locate(path_a), disk.folder.locate(path_b)])
      return {
        label: `Compare ${a.path} with ${b.path}`,
        async run() {
          const [before, after] = await Promise.all([readText(disk, a), readText(disk, b)])
          const plain = (text: string) => text.replaceAll('\r\n', '\n')
          if (plain(before.text) === plain(after.text)) return 'The files have the same text.'
          return showDiff(a.path, b.path, before.text, after.text)
        },
      }
    },
  })

const writeFile = (disk: Disk) =>
  defineTool({
    name: 'write_file',
    description:
      'Writes a whole text file, and makes the folders it needs. It replaces a file that is there. To change a part of a file, use edit_file.',
    input: z.strictObject({ path, content: z.string().max(FILE_MAX_BYTES) }),
    changes: true,
    async prepare({ path, content }) {
      const place = await disk.folder.locateForChange(path)
      const found = await kindOf(place)
      const before = found ? await readText(disk, place) : null
      const after = fitted(content, before?.text ?? null)
      if (before?.text === after) throw new ToolError(`${place.path} has exactly this text already.`)
      const label = `${before ? 'Replace' : 'Make'} ${place.path}`
      return changeCall(disk, label, [{ place, before, after }], `${before ? 'Replaced' : 'Made'} ${place.path}.`)
    },
  })

const edit = {
  old_string: z.string().min(1).describe('The exact text to replace, with its spaces. It has to be in one place only.'),
  new_string: z.string().describe('What comes in its place.'),
  replace_all: z.boolean().optional().describe('Replaces it in every place.'),
}

const editFile = (disk: Disk) =>
  defineTool({
    name: 'edit_file',
    description:
      'Replaces an exact text in a file. Read the file first, and leave out the line numbers. Give enough text around the change, so that it is in one place only.',
    input: z.strictObject({ path, ...edit }),
    changes: true,
    async prepare({ path, ...change }) {
      const place = await disk.folder.locateForChange(path)
      const before = await readText(disk, place)
      const result = edited(before.text, change)
      if ('problem' in result) throw new ToolError(`${result.problem}. ${place.path} was not changed.`)
      return changeCall(disk, `Edit ${place.path}`, [{ place, before, after: result.text }], `Changed ${place.path}.`)
    },
  })

const multiEdit = (disk: Disk) =>
  defineTool({
    name: 'multi_edit',
    description:
      'Makes several exact edits in one file. Each one sees what the ones before it changed. When one does not fit, nothing is changed.',
    input: z.strictObject({ path, edits: z.array(z.strictObject(edit)).min(1).max(EDITS_MAX) }),
    changes: true,
    async prepare({ path, edits }) {
      const place = await disk.folder.locateForChange(path)
      const before = await readText(disk, place)
      let after = before.text
      for (const [index, change] of edits.entries()) {
        const result = edited(after, change)
        if ('problem' in result) {
          throw new ToolError(
            `Edit ${index + 1} of ${edits.length} does not fit: ${result.problem}. ${place.path} was not changed, also not by the other edits.`,
          )
        }
        after = result.text
      }
      if (after === before.text) throw new ToolError(`Together these edits change nothing in ${place.path}.`)
      const label = `Edit ${place.path} in ${counted(edits.length, 'place')}`
      return changeCall(
        disk,
        label,
        [{ place, before, after }],
        `Made ${counted(edits.length, 'edit')} in ${place.path}.`,
      )
    },
  })

/** What a patch makes of its files. Touches nothing. */
async function planPatch(disk: Disk, files: FilePatch[]): Promise<Planned[]> {
  const planned: Planned[] = []
  for (const file of files) {
    const name = file.to ?? file.from
    if (name === null) throw new ToolError('A part of the patch has /dev/null on both sides. Nothing was changed.')
    const from = file.from === null ? null : await disk.folder.locateForChange(file.from)
    const to = file.to === null ? null : await disk.folder.locateForChange(file.to)
    const isMove = from !== null && to !== null && from.path !== to.path
    if (to && (from === null || isMove) && (await kindOf(to))) {
      throw new ToolError(`The patch makes ${to.path}, which is there already. Nothing was changed.`)
    }
    const before = from && (await readText(disk, from))
    const after = patched(before?.text ?? '', file, name)
    if (from && (to === null || isMove)) planned.push({ place: from, before, after: null })
    if (to === null && after !== '') {
      throw new ToolError(
        `The patch deletes ${name}, but does not hold all of its text. Nothing was changed. Use delete_file.`,
      )
    }
    if (to) planned.push({ place: to, before: isMove ? null : before, after })
  }
  const paths = planned.map(({ place }) => place.path.toLowerCase())
  const twice = planned.find(({ place }, at) => paths.indexOf(place.path.toLowerCase()) !== at)
  if (twice)
    throw new ToolError(`The patch has ${twice.place.path} twice. Nothing was changed. Put its hunks together.`)
  return planned.filter(({ before, after }) => before?.text !== after)
}

const applyPatch = (disk: Disk) =>
  defineTool({
    name: 'apply_patch',
    description:
      'Applies a unified diff to one or more files. When one hunk does not fit, no file is changed. Line numbers can be off as long as the lines around the change are right. "--- /dev/null" makes a file and "+++ /dev/null" deletes one.',
    input: z.strictObject({ patch: z.string().min(1).max(FILE_MAX_BYTES).describe('With ---, +++ and @@ lines.') }),
    changes: true,
    async prepare({ patch }) {
      const files = parsePatch(patch)
      const planned = await planPatch(disk, files)
      if (planned.length === 0) throw new ToolError('The patch changes nothing.')
      const names = planned.map(({ place }) => place.path)
      const label = names.length === 1 ? `Patch ${names[0]}` : `Patch ${names.length} files`
      const hunks = files.reduce((sum, file) => sum + file.hunks.length, 0)
      const what = (one: Planned) => (one.after === null ? 'deleted' : one.before ? 'changed' : 'made')
      const done = `Applied ${counted(hunks, 'hunk')}:\n${planned.map((one) => `- ${one.place.path}: ${what(one)}`).join('\n')}`
      return changeCall(disk, label, planned, done)
    },
  })

const deleteFile = (disk: Disk) =>
  defineTool({
    name: 'delete_file',
    description: 'Deletes one file. It does not delete folders.',
    input: z.strictObject({ path }),
    changes: true,
    async prepare({ path }) {
      const place = await source(disk, path)
      assertAllowed(disk, place.path)
      if (disk.editor.unsaved(place.full) !== null) {
        throw new ToolError(`${place.path} is changed in the editor and not saved. Ask the person to save it first.`)
      }
      // An image can be deleted too. There is only no text to show.
      const text = await readText(disk, place).then(
        (file) => file.text,
        () => null,
      )
      const label = `Delete ${place.path}`
      return {
        label,
        question:
          text === null
            ? {
                kind: 'other',
                title: `${label}?`,
                detail: `${counted((await kindOf(place))?.size ?? 0, 'byte')}, no text.`,
              }
            : { kind: 'files', title: `${label}?`, files: [{ path: place.path, before: text, after: null }] },
        async run() {
          await source(disk, path)
          await applyAll(disk, [{ type: 'delete', full: place.full }], [place])
          return `Deleted ${place.path}.`
        },
      }
    },
  })

const twoPaths = z.strictObject({
  from: path,
  to: path,
  overwrite: z.boolean().optional().describe('Replaces a file that is there already.'),
})

/** The bytes stay as they are, so this also works for images. */
const moveFile = (disk: Disk) =>
  defineTool({
    name: 'move_file',
    description: 'Moves or renames one file. Other files that name it are not changed.',
    input: twoPaths,
    changes: true,
    async prepare({ from, to, overwrite = false }) {
      const start = await source(disk, from)
      const end = await target(disk, to, overwrite)
      if (start.path === end.path) throw new ToolError('Both paths are the same.')
      assertAllowed(disk, start.path, end.path)
      const label = `Move ${start.path} to ${end.path}`
      return {
        label,
        question: { kind: 'other', title: `${label}?`, detail: end.exists ? `It replaces ${end.path}.` : '' },
        async run() {
          await Promise.all([source(disk, from), target(disk, to, overwrite)])
          await applyAll(disk, [{ type: 'move', full: start.full, to: end.full, overwrite }], [start, end])
          return `Moved ${start.path} to ${end.path}.`
        },
      }
    },
  })

const copyFile = (disk: Disk) =>
  defineTool({
    name: 'copy_file',
    description: 'Copies one text file.',
    input: twoPaths,
    changes: true,
    async prepare({ from, to, overwrite = false }) {
      const start = await source(disk, from)
      const end = await target(disk, to, overwrite)
      if (start.path === end.path) throw new ToolError('Both paths are the same.')
      const { text, encoding } = await readText(disk, start)
      const before = end.exists ? await readText(disk, end) : null
      // The copy gets the encoding of what is copied. An old file with another one would not.
      if (before && before.encoding !== encoding) {
        throw new ToolError(`${end.path} has another encoding. Delete it first.`)
      }
      const planned = [{ place: end, before, after: text, encoding }]
      return changeCall(disk, `Copy ${start.path} to ${end.path}`, planned, `Copied ${start.path} to ${end.path}.`)
    },
  })

const makeDirectory = (disk: Disk) =>
  defineTool({
    name: 'make_directory',
    description: 'Makes an empty folder, with the folders above it. write_file makes the folders it needs by itself.',
    input: z.strictObject({ path }),
    changes: true,
    async prepare({ path }) {
      const place = await disk.folder.locateForChange(path)
      const found = await kindOf(place)
      if (found)
        throw new ToolError(`${place.path} is there already${found.kind === 'folder' ? '' : ' and is no folder'}.`)
      assertAllowed(disk, place.path)
      return {
        label: `Make the folder ${place.path}`,
        question: { kind: 'other', title: `Make the folder ${place.path}?`, detail: '' },
        async run() {
          // Again: a link could have taken a place on the way.
          await mkdir((await disk.folder.locateForChange(path)).full, { recursive: true })
          return `Made the folder ${place.path}.`
        },
      }
    },
  })

export const fileTools = (disk: Disk): AgentTool[] =>
  [
    readFile,
    listDirectory,
    fileExists,
    diffFiles,
    writeFile,
    editFile,
    multiEdit,
    applyPatch,
    moveFile,
    copyFile,
    deleteFile,
    makeDirectory,
  ].map((make) => make(disk))
