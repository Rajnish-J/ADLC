// What servers wrote while the tests ran: new lines of the log files that the project names, and the output of the server
// that was started for the tests. Older lines are never read.
import { open, stat } from 'node:fs/promises'
import type { WorkFolder } from '../runs/folder.js'

/** Read of one file. The end counts more than the start: a failure comes late. */
export const LOG_MAX_BYTES = 200_000

export interface CapturedLog {
  /** The file, from the folder of the project. Null for the output of the server that was started. */
  path: string | null
  text: string
}

export class LogFiles {
  private constructor(
    private readonly folder: WorkFolder,
    /** How long each file was at the start. */
    private readonly sizes: Map<string, number>,
  ) {}

  static async watch(folder: WorkFolder, paths: readonly string[]): Promise<LogFiles> {
    const sizes = new Map<string, number>()
    for (const path of paths) {
      const plain = path.replaceAll('\\', '/')
      sizes.set(plain, await sizeOf(folder, plain))
    }
    return new LogFiles(folder, sizes)
  }

  /** What was added since the start, without what cannot be read. */
  async added(): Promise<CapturedLog[]> {
    const logs: CapturedLog[] = []
    for (const [path, before] of this.sizes) {
      try {
        const text = await this.newText(path, before)
        if (text.trim()) logs.push({ path, text })
      } catch {
        // It is behind a link, or was deleted meanwhile.
      }
    }
    return logs
  }

  private async newText(path: string, before: number): Promise<string> {
    const file = await open(await this.folder.locate(path), 'r')
    try {
      const { size } = await file.stat()
      // A file that is shorter now was started again.
      const from = size < before ? 0 : before
      const start = Math.max(from, size - LOG_MAX_BYTES)
      const { bytesRead, buffer } = await file.read(Buffer.alloc(size - start), 0, size - start, start)
      const text = buffer.toString('utf8', 0, bytesRead)
      // The first line is not whole. Half a line can hide half a secret.
      return start > from ? `[older lines left out]\n${text.slice(text.indexOf('\n') + 1)}` : text
    } finally {
      await file.close()
    }
  }
}

async function sizeOf(folder: WorkFolder, path: string): Promise<number> {
  try {
    return (await stat(await folder.locate(path))).size
  } catch {
    return 0
  }
}

/** Puts the time in front of each line, because many servers do not say it. */
export class TimedLines {
  private rest = ''
  /** The time at which the unfinished line began. */
  private began = ''

  constructor(
    private readonly onLines: (text: string) => void,
    private readonly now: () => Date = () => new Date(),
  ) {}

  add(text: string): void {
    const lines = (this.rest + text).split(/\r?\n/)
    const time = this.now().toISOString()
    const isFirstNew = this.rest === ''
    this.rest = lines.pop()!
    if (lines.length > 0) {
      this.onLines(lines.map((line, at) => `${at === 0 && !isFirstNew ? this.began : time} ${line}\n`).join(''))
      this.began = time
    } else if (isFirstNew) this.began = time
  }

  end(): void {
    if (this.rest) this.onLines(`${this.began} ${this.rest}\n`)
    this.rest = ''
  }
}
