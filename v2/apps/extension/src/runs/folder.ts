// Reads and writes files in the open folder. It never follows a link: a repository can hold one that leads elsewhere.
import { appendFile, lstat, mkdir, readFile, rename, rm, rmdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { setTimeout } from 'node:timers/promises'

const RENAME_TRIES = 20
const RENAME_WAIT_MS = 50

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

/** Windows refuses to replace a file while somebody reads it, which a harness does. */
async function renameSoon(from: string, to: string): Promise<void> {
  for (let tries = 0; ; tries++) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (tries === RENAME_TRIES || !['EPERM', 'EACCES', 'EBUSY'].includes(codeOf(error) ?? '')) throw error
      await setTimeout(RENAME_WAIT_MS)
    }
  }
}

/** Where a file is written before it takes the place of the old one. */
export const partialOf = (path: string) => `${path}.adlc-tmp`

export class WorkFolder {
  private lastWrite: Promise<void> = Promise.resolve()

  constructor(readonly root: string) {}

  /** The text of a file. Null when it does not exist. */
  async read(path: string): Promise<string | null> {
    const full = await this.locate(path)
    try {
      return await readFile(full, 'utf8')
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return null
      throw error
    }
  }

  /** The size of a file. Null when it does not exist. */
  async size(path: string): Promise<number | null> {
    const full = await this.locate(path)
    try {
      return (await lstat(full)).size
    } catch (error) {
      if (codeOf(error) === 'ENOENT') return null
      throw error
    }
  }

  /** Replaces the file at once, so that nobody reads half of it. One write after the other. */
  write(path: string, text: string): Promise<void> {
    const write = this.lastWrite.then(() => this.replace(path, text))
    this.lastWrite = write.catch(() => {})
    return write
  }

  /** Adds to the end of a file, and makes it when it is not there. A crash can leave half of what was added. */
  append(path: string, text: string): Promise<void> {
    const write = this.lastWrite.then(async () => {
      const full = await this.locate(path)
      await mkdir(dirname(full), { recursive: true })
      await appendFile(full, text, 'utf8')
    })
    this.lastWrite = write.catch(() => {})
    return write
  }

  /** Deletes a file, or a folder with everything in it. */
  async remove(path: string): Promise<void> {
    await rm(await this.locate(path), { recursive: true, force: true })
  }

  /** Deletes a folder when nothing is left in it. */
  async removeIfEmpty(path: string): Promise<void> {
    await rmdir(await this.locate(path)).catch(() => {})
  }

  private async replace(path: string, text: string): Promise<void> {
    const full = await this.locate(path)
    // Always the same name, so that one a crash left is used again.
    const partial = await this.locate(partialOf(path))
    await mkdir(dirname(full), { recursive: true })
    try {
      await writeFile(partial, text, 'utf8')
      await renameSoon(partial, full)
    } catch (error) {
      await rm(partial, { force: true })
      throw error
    }
  }

  /** Where a path of the folder is on this computer. Refuses one that leads out of it, also through a link. */
  async locate(path: string): Promise<string> {
    const parts = path.split('/')
    if (parts.some((part) => !part || part === '.' || part === '..' || /[\\:]/.test(part))) {
      throw new Error(`${path} is not a path in the folder.`)
    }
    let full = this.root
    for (const part of parts) {
      full = join(full, part)
      try {
        if ((await lstat(full)).isSymbolicLink()) throw new Error(`${path} is behind a link.`)
      } catch (error) {
        if (codeOf(error) === 'ENOENT') break
        throw error
      }
    }
    return join(this.root, ...parts)
  }
}
