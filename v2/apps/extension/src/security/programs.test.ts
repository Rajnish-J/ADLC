import { chmod } from 'node:fs/promises'
import { delimiter } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { programsOutside } from './programs.js'

const isWindows = process.platform === 'win32'
let folder: TempFolder
beforeEach(async () => {
  folder = await tempFolder()
})
afterEach(() => folder.remove())

const program = async (path: string, says: string) => {
  const file = isWindows ? `${path}.cmd` : path
  await folder.write(file, isWindows ? `@echo ${says} %1\r\n@exit /b 3\r\n` : `#!/bin/sh\necho ${says} $1\nexit 3\n`)
  await chmod(folder.at(file), 0o755)
}
const pathOf = (...folders: string[]) => ({ ...process.env, PATH: folders.join(delimiter) })

it('runs a program that is installed, and says how it ended', async () => {
  await program('tools/scan', 'installed')
  const run = programsOutside(folder.at('repo'), pathOf(folder.at('tools')))
  const ran = await run('scan', ['one'], folder.root, 10_000)
  expect([ran?.code, ran?.output.trim()]).toEqual([3, 'installed one'])
  expect(await run('another', [], folder.root, 10_000)).toBeNull()
})

it('never runs one out of the repository, where the coding agent can put it', async () => {
  await program('repo/node_modules/.bin/scan', 'mine')
  const inside = folder.at('repo/node_modules/.bin')
  await program('repo/scan', 'mine too')
  expect(
    await programsOutside(folder.at('repo'), pathOf(inside, folder.at('repo'), '.', ''))(
      'scan',
      [],
      folder.at('repo'),
      10_000,
    ),
  ).toBeNull()
  await program('tools/scan', 'installed')
  const run = programsOutside(folder.at('repo'), pathOf(inside, folder.at('tools')))
  expect((await run('scan', [], folder.at('repo'), 10_000))?.output).toContain('installed')
})
