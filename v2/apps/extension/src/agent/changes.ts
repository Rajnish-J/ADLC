// Changes of files by the coding agent. First a change is worked out without touching anything, so that the person can
// see it. Then it goes through the editor, and lands completely or not at all.
import { lstat, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import type { AgentFolder, Place } from './paths.js'
import { decode, encode, isMixed, type Encoding } from './text.js'
import { ToolError, type FileChange, type PreparedCall } from './tool.js'

/** Larger files are neither read nor changed. */
export const FILE_MAX_BYTES = 1_000_000

/** One step that an editor takes. */
export type Step =
  | {
      type: 'write'
      full: string
      text: string
      bytes: Uint8Array
      encoding: Encoding
      isNew: boolean
      /** The editor would change more than the text, so the bytes are written as they are. */
      isExact: boolean
    }
  | { type: 'delete'; full: string }
  | { type: 'move'; full: string; to: string; overwrite: boolean }

export interface Editor {
  /** The text of a file that is changed in the editor and not saved. Null when there is no such change. */
  unsaved(full: string): string | null
  /** Takes the steps in one go, so that one undo takes them back, and saves. False when it did not work. */
  apply(steps: Step[]): Promise<boolean>
}

export interface Disk {
  folder: AgentFolder
  editor: Editor
  /** Why a rule of the project or the person forbids a change of this file. Null when none does. */
  forbids?(path: string): string | null
}

export interface OpenFile extends Place {
  text: string
  encoding: Encoding
  isUnsaved: boolean
}

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code
const isGone = (error: unknown) => ['ENOENT', 'ENOTDIR'].includes(codeOf(error) ?? '')

/** What is at a place. Null for nothing. */
export async function kindOf({ full }: Place): Promise<{ kind: 'file' | 'folder' | 'other'; size: number } | null> {
  try {
    const found = await lstat(full)
    return { kind: found.isFile() ? 'file' : found.isDirectory() ? 'folder' : 'other', size: found.size }
  } catch (error) {
    if (isGone(error)) return null
    throw error
  }
}

async function bytesOf(place: Place): Promise<Uint8Array> {
  const found = await kindOf(place)
  if (!found) throw new ToolError(`There is no file ${place.path}.`)
  if (found.kind !== 'file') throw new ToolError(`${place.path || 'The open folder'} is no file.`)
  if (found.size > FILE_MAX_BYTES) {
    throw new ToolError(
      `${place.path} has ${found.size} bytes. Files over ${FILE_MAX_BYTES} bytes are not read or changed.`,
    )
  }
  return readFile(place.full)
}

/** The text of a file as the person sees it: with what they changed and did not save. */
export async function readText({ editor }: Disk, place: Place): Promise<OpenFile> {
  const found = decode(await bytesOf(place))
  if (!found) throw new ToolError(`${place.path} is no text.`)
  const unsaved = editor.unsaved(place.full)
  return { ...place, encoding: found.encoding, text: unsaved ?? found.text, isUnsaved: unsaved !== null }
}

/** What becomes of one file. A text of null deletes it. */
export interface Planned {
  place: Place
  /** Null for a new file. */
  before: OpenFile | null
  after: string | null
  /** For a new file that is not in UTF-8. */
  encoding?: Encoding
}

const same = (a: Uint8Array | null, b: Uint8Array | null) => (a && b ? Buffer.compare(a, b) === 0 : a === b)
const onDisk = (full: string) =>
  readFile(full).catch((error: unknown) => {
    if (isGone(error)) return null
    throw error
  })

function stepFor({ place, before, after, encoding = before?.encoding ?? 'utf8' }: Planned): Step {
  if (after === null) return { type: 'delete', full: place.full }
  const bytes = encode({ text: after, encoding })
  if (!bytes)
    throw new ToolError(
      `${place.path} is an old file in ${encoding}, which has no place for some of the new characters.`,
    )
  if (bytes.length > FILE_MAX_BYTES) {
    throw new ToolError(
      `${place.path} would have ${bytes.length} bytes, over the limit of ${FILE_MAX_BYTES}. Nothing was changed.`,
    )
  }
  const isExact = isMixed(after) || (before !== null && isMixed(before.text))
  if (isExact && before?.isUnsaved) {
    throw new ToolError(`${place.path} is changed in the editor and not saved. Ask the person to save it first.`)
  }
  return { type: 'write', full: place.full, text: after, bytes, encoding, isNew: before === null, isExact }
}

/** Refuses a change that a rule forbids, before anybody is asked. */
export function assertAllowed({ forbids }: Disk, ...paths: string[]): void {
  for (const path of paths) {
    const reason = forbids?.(path)
    if (reason) throw new ToolError(reason)
  }
}

/** A call that changes texts, with the question for the person. */
export function changeCall(disk: Disk, label: string, planned: Planned[], done: string): PreparedCall {
  assertAllowed(disk, ...planned.map(({ place }) => place.path))
  const steps = planned.map(stepFor)
  const files = planned.map(({ place, before, after }): FileChange => ({
    path: place.path,
    before: before?.text ?? null,
    after,
  }))
  const unsaved = planned.filter(({ before }) => before?.isUnsaved).map(({ place }) => place.path)
  const note =
    unsaved.length > 0 ? ` Your changes of ${unsaved.join(', ')} that are not saved yet are saved with it.` : ''
  return {
    label,
    question: { kind: 'files', title: `${label}?${note}`, files },
    async run() {
      for (const { place, before } of planned) {
        // The yes was for what the person saw.
        const now = (await kindOf(place)) ? (await readText(disk, place)).text : null
        if (now !== (before?.text ?? null)) {
          throw new ToolError(`${place.path} was changed meanwhile. Nothing was done. Read it again.`)
        }
      }
      const others = await applyAll(
        disk,
        steps,
        planned.map(({ place }) => place),
      )
      if (others.length === 0) return done
      return `${done}\nThe editor changed more when it saved ${others.join(', ')}, for example the format. Read it again before the next edit.`
    },
  }
}

/** Takes the steps. When one fails, puts everything back. Gives the files that are not as they were meant to be. */
export async function applyAll({ editor }: Disk, steps: Step[], places: Place[]): Promise<string[]> {
  const before = await Promise.all(places.map(async ({ full }) => ({ full, bytes: await onDisk(full) })))
  let isDone = false
  try {
    isDone = await editor.apply(steps)
  } catch {
    // The same as a no. Its message may name folders of the person.
  }
  if (!isDone) {
    const stuck: string[] = []
    for (const [at, { full, bytes }] of before.entries()) {
      try {
        if (same(await onDisk(full), bytes)) continue
        if (bytes === null) await rm(full, { force: true })
        else {
          await mkdir(dirname(full), { recursive: true })
          await writeFile(full, bytes)
        }
      } catch {
        stuck.push(places[at]!.path)
      }
    }
    throw new ToolError(
      stuck.length === 0
        ? 'The editor could not make the change. No file was changed.'
        : `The editor could not make the change, and these files could not be put back: ${stuck.join(', ')}. Tell the person.`,
    )
  }
  const others: string[] = []
  for (const [at, step] of steps.entries()) {
    if (step.type === 'write' && !same(await onDisk(step.full), step.bytes)) others.push(places[at]!.path)
  }
  return others
}
