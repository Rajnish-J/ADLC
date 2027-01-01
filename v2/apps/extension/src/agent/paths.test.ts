import { mkdir, symlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { AgentFolder, cleanPath, isOpenPath } from './paths.js'

let folder: TempFolder
let outside: TempFolder
let guard: AgentFolder
beforeAll(async () => {
  ;[folder, outside] = await Promise.all([tempFolder(), tempFolder()])
  await folder.write('src/App.ts', 'a')
  await folder.write('.git/config', '[core]')
  await folder.write('.env', 'KEY=1')
  await outside.write('notes.txt', 'no')
  // On Windows a junction, which needs no rights. Elsewhere a symbolic link.
  await symlink(outside.root, folder.at('out'), 'junction')
  await symlink(folder.at('.git'), folder.at('history'), 'junction')
  await symlink(folder.at('src'), folder.at('inside'), 'junction')
  guard = await AgentFolder.open(folder.root)
})
afterAll(() => Promise.all([folder.remove(), outside.remove()]))

describe('a path that is fine', () => {
  it.each([
    ['src/App.ts', 'src/App.ts'],
    ['./src//App.ts', 'src/App.ts'],
    ['src\\App.ts', 'src/App.ts'],
    ['src/', 'src'],
    ['.', ''],
    ['new/folder/file.ts', 'new/folder/file.ts'],
    ['src/App.ts/below', 'src/App.ts/below'],
    ['.gitignore', '.gitignore'],
    ['.github/workflows/ci.yml', '.github/workflows/ci.yml'],
    ['.env.example', '.env.example'],
    ['console.ts', 'console.ts'],
    ['com10.txt', 'com10.txt'],
    ['a b/~c.txt', 'a b/~c.txt'],
  ])('%j is %j', async (given, path) => {
    expect(await guard.locate(given)).toEqual({ path, full: join(guard.root, ...path.split('/')) })
  })
})

describe('a path that is refused', () => {
  it.each([
    ['out of the folder', '../other'],
    ['out of the folder, later', 'src/../../other'],
    ['dots that stay inside, too', 'src/../src/App.ts'],
    ['with backslashes', '..\\other'],
    ['from the root', '/etc/passwd'],
    ['of another drive', 'D:\\data'],
    ['of this drive, without a slash', 'C:data'],
    ['of the network', '\\\\server\\share'],
    ['of a device, the long way', '\\\\?\\C:\\data'],
    ['of the person', '~/notes'],
    ['a device', 'NUL'],
    ['a device with an ending', 'src/con.txt'],
    ['a device with a number', 'com1'],
    ['a device with a raised number', 'lpt\u00b2.log'],
    ['a second stream of a file', 'src/App.ts:hidden'],
    ['an ending that Windows drops', '.env.'],
    ['a space that Windows drops', '.git /config'],
    ['a character that nobody sees', '.g\u200cit/config'],
    ['a null character', 'src/App.ts\0.png'],
    ['git', '.git/config'],
    ['git in capitals', '.GIT/hooks/pre-commit'],
    ['git of a part', 'vendor/lib/.git'],
    ['a file with secrets', '.env'],
    ['a file with secrets, in capitals', 'config/.ENV.local'],
    ['a key', 'certs/server.pem'],
    ['the keys of a person', '.ssh/config'],
    ['the sign-in of a program', '.cli/token_cache.json'],
    ['the sign-in of a program without a line', 'tools/accessTokens.json'],
  ])('%s: %j', async (_what, given) => {
    await expect(guard.locate(given)).rejects.toThrow('is refused')
  })

  it.each(['out/notes.txt', 'out', 'history/config', 'inside/App.ts', 'out/new.txt'])(
    'goes through a link: %s',
    async (given) => {
      await expect(guard.locate(given)).rejects.toThrow('through a link')
    },
  )

  it('says nothing about where the folder is', async () => {
    const error = await guard.locate('out/notes.txt').catch((error: Error) => error)
    expect((error as Error).message).not.toContain(folder.root)
    expect((error as Error).message).not.toContain(outside.root)
  })
})

it.runIf(process.platform === 'win32')('knows the real name of a file, whatever the letters', async () => {
  expect((await guard.locate('SRC/app.TS')).path).toBe('src/App.ts')
  expect((await guard.locate('SRC/New.ts')).path).toBe('src/New.ts')
})

it.runIf(process.platform !== 'win32')('refuses a link to a file', async () => {
  await symlink(outside.at('notes.txt'), folder.at('file-link'))
  await expect(guard.locate('file-link')).rejects.toThrow('through a link')
})

it('lets nobody change the folder itself or what belongs to ADLC', async () => {
  await mkdir(folder.at('.adlc'), { recursive: true })
  await writeFile(folder.at('.adlc/environment.json'), '{}')
  await expect(guard.locateForChange('.')).rejects.toThrow('the open folder itself')
  await expect(guard.locateForChange('.adlc/environment.json')).rejects.toThrow('belongs to ADLC')
  expect((await guard.locate('.adlc/environment.json')).path).toBe('.adlc/environment.json')
})

it('works in a folder that is itself behind a link', async () => {
  const behind = await AgentFolder.open(folder.at('inside'))
  expect((await behind.locate('App.ts')).full).toBe((await guard.locate('src/App.ts')).full)
})

it('has the same rules for lists', () => {
  expect(['src/App.ts', '.env', 'a/.git/x', 'id_rsa', 'nul'].filter(isOpenPath)).toEqual(['src/App.ts'])
  expect(cleanPath('a//b')).toBe('a/b')
})
