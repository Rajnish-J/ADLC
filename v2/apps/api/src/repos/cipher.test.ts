import { createCipheriv, randomBytes } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { CredentialCipher, needsRewrite, type CredentialBinding } from './cipher.js'

const key = () => randomBytes(32).toString('base64')
const row: CredentialBinding = { table: 'git_connections', rowId: '0b6d1c0e-7c1f-4f7e-9a51-6f0d9e0b1a01' }

/** A value as the first format wrote it: no additional data. */
function legacy(keyMaterial: string, plain: string): string {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', Buffer.from(keyMaterial, 'base64'), iv, { authTagLength: 16 })
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
  return ['v1', ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64'))].join(':')
}

describe('CredentialCipher', () => {
  const material = key()
  const cipher = new CredentialCipher(material)

  it('encrypts in a v2 envelope with a new IV each time', () => {
    const [first, second] = [cipher.encrypt('github_pat_secret', row), cipher.encrypt('github_pat_secret', row)]
    expect(first).toMatch(/^v2:/)
    expect(first).not.toBe(second)
    expect(first).not.toContain('secret')
    expect(cipher.decrypt(first, row)).toBe('github_pat_secret')
    expect(needsRewrite(first)).toBe(false)
  })

  it('refuses a value moved to another row or another table', () => {
    const stored = cipher.encrypt('github_pat_secret', row)
    expect(() => cipher.decrypt(stored, { ...row, rowId: '5f1e2d3c-4b5a-4968-8776-655443322110' })).toThrow()
    expect(() => cipher.decrypt(stored, { ...row, table: 'github_user_tokens' })).toThrow()
  })

  it('still reads a v1 value, whatever the row, and says it needs writing again', () => {
    const stored = legacy(material, 'github_pat_secret')
    expect(cipher.decrypt(stored, row)).toBe('github_pat_secret')
    expect(needsRewrite(stored)).toBe(true)
    expect(() => new CredentialCipher(key()).decrypt(stored, row)).toThrow()
  })

  it('refuses another key and a changed value', () => {
    const stored = cipher.encrypt('github_pat_secret', row)
    expect(() => new CredentialCipher(key()).decrypt(stored, row)).toThrow()
    const [version, iv, tag, data] = stored.split(':')
    const changed = Buffer.from(data!, 'base64')
    changed[0]! ^= 1
    expect(() => cipher.decrypt([version, iv, tag, changed.toString('base64')].join(':'), row)).toThrow()
    expect(() => cipher.decrypt([version, iv, tag!.slice(0, 8), data].join(':'), row)).toThrow()
    // A v2 value relabelled v1 would skip the binding: it does not decrypt either.
    expect(() => cipher.decrypt(['v1', iv, tag, data].join(':'), row)).toThrow()
    expect(() => cipher.decrypt('plain', row)).toThrow('Unrecognised')
    expect(() => cipher.decrypt(`v3:${[iv, tag, data].join(':')}`, row)).toThrow('Unrecognised')
  })

  it.each(['', 'short', 'a passphrase that is long enough to look like a key', randomBytes(16).toString('base64')])(
    'refuses %j as a key',
    (material) => {
      expect(() => new CredentialCipher(material)).toThrow('32 bytes in base64')
    },
  )
})
