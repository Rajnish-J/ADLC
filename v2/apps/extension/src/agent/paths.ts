// The guard that every path of the coding agent goes through. It gives a place inside the open folder, or refuses: paths
// out of the folder, links, what belongs to git, and files that usually hold secrets (ADR 0015). The rules are the same
// on every system, so that what is refused does not depend on who runs the agent.
import { lstat, realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, sep } from 'node:path'
import { looksSecret } from '@adlc/core'
import { RUNS_FOLDER } from '../mcp/hooks.js'
import { ToolError } from './tool.js'

export interface Place {
  /** From the open folder, with `/`. Empty for the folder itself. */
  path: string
  /** Where it is on this computer. Never told to the model. */
  full: string
}

/** Windows takes these for devices in every folder, with any ending. */
const DEVICE = /^(con|prn|aux|nul|conin\$|conout\$|(com|lpt)[0-9\u00b9\u00b2\u00b3])\s*(\.|$)/i
/** Characters that nobody sees. Some file systems leave them out, so `.g<invisible>it` would be `.git`. */
const INVISIBLE = /[\p{Cc}\p{Cf}]/u
/** Folders and files that hold keys, besides those that `looksSecret` knows. */
const SECRET_PART = /^(\.ssh|\.aws|\.gnupg|\.kube|\.git-credentials|\.htpasswd)$/i
/** Where command line programs keep their sign-in, in a folder of any name. */
const SIGN_IN_FILE = /^(\w*token_?cache|access_?tokens?|service_principal\w*)\.(json|bin)$/i

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code

/** Why a name may not be used. Null when nothing is against it. */
function problemOf(part: string): string | null {
  if (INVISIBLE.test(part)) return 'it has characters that nobody can see'
  if (part.includes(':')) return 'a name cannot hold a colon'
  if (/[. ]$/.test(part)) return 'a name cannot end with a dot or a space'
  if (DEVICE.test(part)) return 'Windows takes this name for a device'
  if (/^\.git$/i.test(part)) return 'the folder .git belongs to git'
  if (SECRET_PART.test(part) || SIGN_IN_FILE.test(part) || looksSecret(part)) return 'it usually holds secrets'
  return null
}

/** Whether the guard lets this path through by its names. For lists: nobody is told about what is left out. */
export const isOpenPath = (path: string) => path.split('/').every((part) => problemOf(part) === null)

/** The path without what does not count, or a refusal. It does not look at the disk. */
export function cleanPath(path: string): string {
  const refuse = (why: string) => new ToolError(`The path ${JSON.stringify(path)} is refused: ${why}.`)
  const plain = path.replaceAll('\\', '/')
  if (plain.startsWith('/') || /^[A-Za-z]:/.test(plain) || /^~(\/|$)/.test(plain)) {
    throw refuse('give it from the open folder, such as src/app.ts')
  }
  const parts = plain.split('/').filter((part) => part !== '' && part !== '.')
  if (parts.includes('..')) throw refuse('it must not hold ..')
  for (const part of parts) {
    const problem = problemOf(part)
    if (problem) throw refuse(problem)
  }
  return parts.join('/')
}

export class AgentFolder {
  /** @param root As the disk names it. */
  private constructor(readonly root: string) {}

  static async open(folder: string): Promise<AgentFolder> {
    return new AgentFolder(await realpath(folder))
  }

  /** Where a path of the model is. The file does not have to exist. */
  async locate(given: string): Promise<Place> {
    const parts = cleanPath(given).split('/').filter(Boolean)
    let there = this.root
    let known = 0
    for (const part of parts) {
      const next = join(there, part)
      try {
        // Also true for a junction of Windows.
        if ((await lstat(next)).isSymbolicLink()) {
          throw new ToolError(`The path ${JSON.stringify(given)} is refused: it goes through a link.`)
        }
      } catch (error) {
        // ENOTDIR: a part before it is a file. Whoever uses the path says so.
        if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') break
        throw error
      }
      there = next
      known++
    }
    // Windows has short names, such as GIT~1 for .git, and takes capitals for small letters. Only the disk knows the name
    // that the rules of a project are about.
    const real = relative(this.root, await realpath(there))
    if (real.startsWith('..') || isAbsolute(real)) {
      throw new ToolError(`The path ${JSON.stringify(given)} is refused: it leads out of the folder.`)
    }
    const path = cleanPath([...real.split(sep), ...parts.slice(known)].filter(Boolean).join('/'))
    return { path, full: join(this.root, ...path.split('/').filter(Boolean)) }
  }

  /** The same for a file that is about to change. */
  async locateForChange(given: string): Promise<Place> {
    const place = await this.locate(given)
    if (place.path === '') throw new ToolError('This is the open folder itself. Name a file in it.')
    if (place.path.split('/')[0]!.toLowerCase() === RUNS_FOLDER) {
      throw new ToolError(`The folder ${RUNS_FOLDER} belongs to ADLC and cannot be changed.`)
    }
    return place
  }
}
