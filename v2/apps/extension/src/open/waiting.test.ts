import { afterEach, beforeEach, expect, it } from 'vitest'
import { tempFolder, type TempFolder } from '../testing/folder.js'
import { WaitingLinks, WAITS_MS } from './waiting.js'

let storage: TempFolder
beforeEach(async () => void (storage = await tempFolder()))
afterEach(() => storage.remove())

const LINK = { platform: 'https://adlc.example.com', target: { project: 'DEMO', story: 42 }, folder: '/work/shop' }

it('gives a link once, to a window with its folder', async () => {
  const links = new WaitingLinks(storage.root)
  await links.put(LINK)
  expect(await links.take(['/work/other'])).toBeNull()
  expect(await links.take([])).toBeNull()
  const windows = Array.from({ length: 6 }, () => new WaitingLinks(storage.root).take(['/work/other', '/work/shop/']))
  expect((await Promise.all(windows)).filter(Boolean)).toEqual([expect.objectContaining(LINK)])
  expect(await links.take(['/work/shop'])).toBeNull()
})

it('keeps the last link only, and not for long', async () => {
  let now = 1_000
  const links = new WaitingLinks(storage.root, () => now)
  await links.put(LINK)
  await links.put({ ...LINK, target: { project: 'DEMO' } })
  expect((await links.take(['/work/shop']))?.target).toEqual({ project: 'DEMO' })
  await links.put(LINK)
  now += WAITS_MS
  expect(await links.take(['/work/shop'])).toBeNull()
})

it('ignores a file that makes no sense', async () => {
  for (const text of ['', '{}', '{"folder":"/work/shop"}']) {
    await storage.write('open-link.json', text)
    expect(await new WaitingLinks(storage.root).take(['/work/shop'])).toBeNull()
  }
})
