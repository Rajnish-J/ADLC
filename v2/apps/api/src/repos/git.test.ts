import { expect, it } from 'vitest'
import { classify } from './git.js'

it.each([
  ["fatal: could not read Username for 'https://github.com': terminal prompts disabled", 'auth', true],
  ["fatal: Authentication failed for 'https://github.com/a/b/'", 'auth', true],
  ["fatal: unable to access 'https://github.com/a/b/': The requested URL returned error: 403", 'auth', false],
  ["fatal: repository 'https://github.com/a/b/' not found", 'not_found', false],
])('tells a token that GitHub does not know from one that may not do it: %s', (stderr, kind, unknownToken) => {
  expect(classify(stderr)).toMatchObject({ kind, unknownToken })
})
