// The extension signs in with a platform access token and nothing else (#42).
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const EXTENSION = fileURLToPath(new URL('../apps/extension', import.meta.url))
const OTHER_AUTH = /vscode\.authentication|authentication\.getSession|microsoft|entra\b|foundry|azure|msal/i

it('has no Microsoft, Entra or Foundry sign-in in its source or manifest', () => {
  const sources = readdirSync(join(EXTENSION, 'src'), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.ts'))
    .map((file) => join('src', file))
  expect(sources.length).toBeGreaterThan(5)
  const found = [...sources, 'package.json', 'esbuild.mjs'].filter((file) =>
    OTHER_AUTH.test(readFileSync(join(EXTENSION, file), 'utf8')),
  )
  expect(found).toEqual([])
})
