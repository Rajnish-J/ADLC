// A folder on disk for one test.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

export async function tempFolder() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'adlc-extension-')))
  const at = (path: string) => join(root, ...path.split('/'))
  return {
    root,
    at,
    exists: (path: string) => existsSync(at(path)),
    read: (path: string) => readFile(at(path), 'utf8'),
    write: async (path: string, text: string) => {
      await mkdir(dirname(at(path)), { recursive: true })
      await writeFile(at(path), text)
    },
    git: (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: 'pipe' }),
    remove: () => rm(root, { recursive: true, force: true, maxRetries: 5 }),
  }
}
export type TempFolder = Awaited<ReturnType<typeof tempFolder>>
