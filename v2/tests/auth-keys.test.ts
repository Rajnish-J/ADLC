import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util'
import { EnvError, loadPublicKeys, loadSigningKey } from '@adlc/core/env'
import { expect, it } from 'vitest'

const script = fileURLToPath(new URL('../scripts/auth-keys.mjs', import.meta.url))
const env = parseEnv(spawnSync(process.execPath, [script], { encoding: 'utf8' }).stdout)
const publicKey = loadPublicKeys(env)![0]!

it('prints a pair that both services accept', () => {
  expect(loadSigningKey(env)).toEqual({ ...publicKey, d: expect.any(String) })
  expect(publicKey).not.toHaveProperty('d')
})

it('returns null when the keys are not set', () => {
  expect([loadSigningKey({}), loadPublicKeys({ AUTH_JWKS: ' ' })]).toEqual([null, null])
})

it.each([
  ['text', () => loadSigningKey({ AUTH_SIGNING_KEY: 'secret-text' })],
  ['a public key to sign with', () => loadSigningKey({ AUTH_SIGNING_KEY: JSON.stringify(publicKey) })],
  ['an empty key set', () => loadPublicKeys({ AUTH_JWKS: '{"keys":[]}' })],
  ['a private key in the key set', () => loadPublicKeys({ AUTH_JWKS: `{"keys":[${env.AUTH_SIGNING_KEY}]}` })],
  ['a repeated kid', () => loadPublicKeys({ AUTH_JWKS: JSON.stringify({ keys: [publicKey, publicKey] }) })],
])('refuses %s without showing the value', (_name, load) => {
  expect(load).toThrow(EnvError)
  expect(load).not.toThrow(/secret-text|"d"/)
})
