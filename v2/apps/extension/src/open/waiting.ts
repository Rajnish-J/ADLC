// A link that goes on in another window. The window that got it writes it down, opens the folder, and the window of that
// folder takes it. A file, because the two windows share nothing else, and because only one of them can take it.
import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { OpenTargetSchema } from '@adlc/contracts'
import { z } from 'zod'

/** VS Code may ask the person something before it opens the folder. */
export const WAITS_MS = 10 * 60_000
const FILE = 'open-link.json'

const WaitingSchema = z.object({
  id: z.uuid(),
  /** The address of the web app. */
  platform: z.string(),
  target: OpenTargetSchema,
  /** The full path. It stays on this computer. */
  folder: z.string(),
  at: z.number(),
})
export type WaitingLink = Omit<z.infer<typeof WaitingSchema>, 'id' | 'at'>

/** As the system compares them: Windows takes big and small letters as the same. */
export const isSameFolder = (one: string, other: string) => relative(one, other) === ''

export class WaitingLinks {
  private readonly path: string

  /** @param storage The folder that all windows of this computer share. */
  constructor(
    private readonly storage: string,
    private readonly now: () => number = Date.now,
  ) {
    this.path = join(storage, FILE)
  }

  /** Only the last one waits. */
  async put(link: WaitingLink): Promise<void> {
    await mkdir(this.storage, { recursive: true })
    const own = this.newPath()
    await writeFile(own, JSON.stringify({ ...link, id: randomUUID(), at: this.now() }))
    await rename(own, this.path)
  }

  /** The link for one of these folders, or null. It is given once, whoever asks. */
  async take(folders: readonly string[]): Promise<WaitingLink | null> {
    const seen = await read(this.path)
    if (!seen || !this.isFor(seen, folders)) return null
    const own = this.newPath()
    try {
      // Of two windows, one cannot rename it any more.
      await rename(this.path, own)
    } catch {
      return null
    }
    const taken = await read(own)
    await rm(own, { force: true })
    return taken && this.isFor(taken, folders) ? taken : null
  }

  private isFor({ folder, at }: z.infer<typeof WaitingSchema>, folders: readonly string[]): boolean {
    return Math.abs(this.now() - at) < WAITS_MS && folders.some((one) => isSameFolder(one, folder))
  }

  private newPath = () => join(this.storage, `open-link-${randomUUID()}.tmp`)
}

async function read(path: string) {
  try {
    return WaitingSchema.safeParse(JSON.parse(await readFile(path, 'utf8'))).data ?? null
  } catch {
    return null
  }
}
