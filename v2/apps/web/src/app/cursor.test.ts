import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const SRC = fileURLToPath(new URL('..', import.meta.url))

it('globals.css alone decides about the hand cursor', () => {
  const own = readdirSync(SRC, { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .filter((file) => /cursor-(pointer|default|not-allowed)/.test(readFileSync(`${SRC}/${file}`, 'utf8')))
  expect(own).toEqual([])
  expect(readFileSync(`${SRC}/app/globals.css`, 'utf8').match(/cursor: pointer/g)).toHaveLength(1)
})
