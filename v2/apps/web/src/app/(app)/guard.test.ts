// The (app) layout does not redirect, so every page under it must.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const root = fileURLToPath(new URL('.', import.meta.url))
const pages = readdirSync(root, { recursive: true, encoding: 'utf8' }).filter((file) => file.endsWith('page.tsx'))

it('finds the pages', () => {
  expect(pages.length).toBeGreaterThanOrEqual(4)
})

it.each(pages)('%s asks who is signed in before showing anything', (page) => {
  expect(readFileSync(join(root, page), 'utf8')).toMatch(/await (Promise\.all\(\[)?(getMe|getFromApi)\(/)
})
