// What the platform is told about this computer. Only its person sees that.
import { randomUUID } from 'node:crypto'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { hostname } from 'node:os'
import { join } from 'node:path'
import { ThisComputerSchema, type ThisComputer } from '@adlc/contracts'

const FILE = 'computer-id'
const PLATFORMS: Partial<Record<NodeJS.Platform, ThisComputer['platform']>> = {
  win32: 'windows',
  darwin: 'macos',
  linux: 'linux',
}

/**
 * The key that this computer was given when ADLC was used here for the first time. A file, because two windows that open
 * together have to end up with the same one: only one of them can create it.
 */
function keyIn(storage: string): string {
  const path = join(storage, FILE)
  const made = randomUUID()
  try {
    mkdirSync(storage, { recursive: true })
    writeFileSync(path, made, { flag: 'wx' })
    return made
  } catch {
    try {
      const known = ThisComputerSchema.shape.key.safeParse(readFileSync(path, 'utf8').trim()).data
      if (known) return known
      writeFileSync(path, made)
    } catch {
      // The disk is full or read-only. The key is good until the window closes.
    }
    return made
  }
}

/** @param storage The folder that all windows of this computer share. */
export function thisComputer(storage: string, name = hostname(), platform = process.platform): () => ThisComputer {
  let known: ThisComputer | null = null
  return () =>
    (known ??= {
      key: keyIn(storage),
      name: ThisComputerSchema.shape.name.safeParse(name.slice(0, 100)).data ?? 'This computer',
      platform: PLATFORMS[platform] ?? 'other',
    })
}
