// Takes secrets out of evidence before it leaves this computer (ADR 0011): by their shape, with the rules that the
// platform applies again, and by the values in the .env files of the folder. Those values are only compared here.
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { redactEvidence, type EvidenceItem } from '@adlc/contracts'
import { looksSecret } from '@adlc/core'

const DEPTH = 3
const FOLDERS_MAX = 500
const FILE_MAX_BYTES = 256 * 1024
const LEFT_OUT = new Set(['node_modules', 'dist', 'build', 'vendor'])

const isEnvFile = (name: string) => /^\.env(\.|$)/i.test(name) && looksSecret(name)

/** Whether `secretValuesIn` reads this file of the folder, so that its values are taken out of everything that leaves. */
export function isKnownEnvFile(path: string): boolean {
  const folders = path.split('/')
  const name = folders.pop()!
  return isEnvFile(name) && folders.length <= DEPTH && !folders.some((at) => at.startsWith('.') || LEFT_OUT.has(at))
}

/**
 * The values that the text of a .env file sets.
 * @param isWanted Only those of names that it says yes to.
 */
export function envValues(text: string, isWanted: (name: string) => boolean = () => true): string[] {
  const values: string[] = []
  // A quoted value can go over several lines.
  for (const [, name = '', raw = ''] of text.matchAll(
    /^[ \t]*(?:export[ \t]+)?([\w.-]+)[ \t]*=[ \t]*("(?:\\[\s\S]|[^"\\])*"|'[^']*'|`[^`]*`|[^\r\n]*)/gm,
  )) {
    if (!isWanted(name)) continue
    const quote = /^(["'`])([\s\S]*)\1$/.exec(raw)
    if (!quote) {
      values.push(raw.replace(/\s#.*$/, '').trim())
      continue
    }
    const inside = quote[2]!
    values.push(inside)
    if (quote[1] === '"') values.push(inside.replaceAll('\\n', '\n').replaceAll('\\"', '"'))
  }
  return [...new Set(values)].filter(Boolean)
}

/** The values in the .env files of a folder and of the folders a little below it, where the parts of a project are. */
export async function secretValuesIn(folder: string, isWanted?: (name: string) => boolean): Promise<string[]> {
  const values = new Set<string>()
  let folders = [folder]
  let seen = 0
  for (let depth = 0; depth <= DEPTH && folders.length > 0; depth++) {
    const below: string[] = []
    for (const at of folders) {
      if (++seen > FOLDERS_MAX) return [...values]
      const entries = await readdir(at, { withFileTypes: true }).catch(() => [])
      for (const entry of entries) {
        const path = join(at, entry.name)
        if (entry.isDirectory() && !entry.name.startsWith('.') && !LEFT_OUT.has(entry.name)) below.push(path)
        // A link counts too: its values are used by the project, wherever they are.
        if (entry.isDirectory() || !isEnvFile(entry.name)) continue
        for (const value of envValues(await smallText(path), isWanted)) values.add(value)
      }
    }
    folders = below
  }
  return [...values]
}

async function smallText(path: string): Promise<string> {
  try {
    const { size } = await stat(path)
    return size > FILE_MAX_BYTES ? '' : await readFile(path, 'utf8')
  } catch {
    return ''
  }
}

/** The items as they may be sent. */
export const readyToSend = (items: readonly EvidenceItem[], values: readonly string[]): EvidenceItem[] =>
  items.map((item) => redactEvidence(item, values))
