import { randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CredentialCipher } from './cipher.js'

const key = () => randomBytes(32).toString('base64')

describe('CredentialCipher', () => {
  const cipher = new CredentialCipher(key())

  it('encrypts in a v1 envelope with a new IV each time', () => {
    const [first, second] = [cipher.encrypt('github_pat_secret'), cipher.encrypt('github_pat_secret')]
    expect(first).toMatch(/^v1:/)
    expect(first).not.toBe(second)
    expect(first).not.toContain('secret')
    expect(cipher.decrypt(first)).toBe('github_pat_secret')
  })

  it('refuses another key and a changed value', () => {
    const stored = cipher.encrypt('github_pat_secret')
    expect(() => new CredentialCipher(key()).decrypt(stored)).toThrow()
    const [version, iv, tag, data] = stored.split(':')
    const changed = Buffer.from(data!, 'base64')
    changed[0]! ^= 1
    expect(() => cipher.decrypt([version, iv, tag, changed.toString('base64')].join(':'))).toThrow()
    expect(() => cipher.decrypt([version, iv, tag!.slice(0, 8), data].join(':'))).toThrow()
    expect(() => cipher.decrypt('plain')).toThrow('Unrecognised')
  })

  it.each(['', 'short', 'a passphrase that is long enough to look like a key', randomBytes(16).toString('base64')])(
    'refuses %j as a key',
    (material) => {
      expect(() => new CredentialCipher(material)).toThrow('32 bytes in base64')
    },
  )
})
