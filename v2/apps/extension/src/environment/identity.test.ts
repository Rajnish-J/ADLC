import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ThisComputerSchema } from '@adlc/contracts'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { thisComputer } from './identity.js'

let folder: string
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'adlc-id-'))
})
afterEach(() => rm(folder, { recursive: true, force: true }))

it('is the same computer in every window, and after a restart', () => {
  const first = thisComputer(join(folder, 'new'), 'laptop', 'darwin')()
  expect(first).toMatchObject({ name: 'laptop', platform: 'macos' })
  expect(thisComputer(join(folder, 'new'), 'laptop', 'darwin')()).toEqual(first)
})

it('always has what the platform takes, whatever the computer is called', () => {
  for (const name of ['x'.repeat(300), '', 'a\nb']) {
    expect(ThisComputerSchema.safeParse(thisComputer(folder, name, 'aix')()).success).toBe(true)
  }
})

it('gets a new key when the file is broken', async () => {
  await writeFile(join(folder, 'computer-id'), 'nonsense')
  const { key } = thisComputer(folder)()
  expect(await readFile(join(folder, 'computer-id'), 'utf8')).toBe(key)
})
