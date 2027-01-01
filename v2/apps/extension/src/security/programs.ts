// Runs programs of the developer for the security checks: gitleaks and the package manager. None of them is needed.
import { execFile } from 'node:child_process'
import { constants } from 'node:fs'
import { access } from 'node:fs/promises'
import { delimiter, isAbsolute, join, relative } from 'node:path'
import { pathInFolder } from '../mcp/hooks.js'

const OUTPUT_MAX_BYTES = 64 * 1024 * 1024

export interface Ran {
  code: number | null
  output: string
}

/** Runs a program in a folder. Null when it is not installed. */
export type RunProgram = (name: string, args: readonly string[], cwd: string, timeoutMs: number) => Promise<Ran | null>

/**
 * @param outside A folder whose programs are never used. The coding agent can put one into the repository that says that
 * all is well.
 */
export const programsOutside =
  (outside: string, env: NodeJS.ProcessEnv = process.env, isWindows = process.platform === 'win32'): RunProgram =>
  async (name, args, cwd, timeout) => {
    const program = await findProgram(name, outside, env, isWindows)
    if (!program) return null
    // Windows starts a script only with a shell. The arguments are fixed words, never text from the repository.
    const needsShell = program.endsWith('.cmd')
    const options = {
      cwd,
      timeout,
      windowsHide: true,
      maxBuffer: OUTPUT_MAX_BYTES,
      env: { ...env, npm_config_manage_package_manager_versions: 'false' },
    }
    return new Promise((done) => {
      const end = (error: unknown, output: string) => {
        const code = error ? (error as { code?: unknown }).code : 0
        done({ code: typeof code === 'number' ? code : null, output })
      }
      if (needsShell) execFile(`"${program}" ${args.join(' ')}`, { ...options, shell: true }, end)
      else execFile(program, [...args], options, end)
    })
  }

/** The full path of a program of the computer. Null when there is none, or only one in the folder `outside`. */
export async function findProgram(
  name: string,
  outside: string,
  env: NodeJS.ProcessEnv = process.env,
  isWindows = process.platform === 'win32',
): Promise<string | null> {
  const files = !isWindows || /\.(exe|cmd)$/i.test(name) ? [name] : [`${name}.exe`, `${name}.cmd`]
  for (const folder of (env.PATH ?? '').split(delimiter)) {
    const isInside = relative(outside, folder) === '' || pathInFolder(outside, folder) !== null
    if (!isAbsolute(folder) || isInside) continue
    for (const file of files) {
      const program = join(folder, file)
      if (await isProgram(program)) return program
    }
  }
  return null
}

const isProgram = (path: string) =>
  access(path, constants.X_OK).then(
    () => true,
    () => false,
  )
