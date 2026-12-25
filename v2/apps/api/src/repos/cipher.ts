// GitHub credentials at rest: AES-256-GCM with REPO_CREDENTIAL_KEY and a random IV per value, in an envelope that
// starts with the key version, `v1:`. A token is decrypted only to hand it to GitHub or git.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const VERSION = 'v1'
const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16
// 32 bytes in base64.
const KEY = /^[A-Za-z0-9+/]{43}=$/

export class CredentialCipher {
  private readonly key: Buffer

  constructor(keyMaterial: string) {
    if (!KEY.test(keyMaterial)) {
      throw new Error('REPO_CREDENTIAL_KEY must be 32 bytes in base64 (openssl rand -base64 32).')
    }
    this.key = Buffer.from(keyMaterial, 'base64')
  }

  encrypt(plain: string): string {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES })
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return [VERSION, ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64'))].join(':')
  }

  /** Throws when the value was written with another key or has been changed. */
  decrypt(stored: string): string {
    const [version, iv, tag, data] = stored.split(':')
    if (version !== VERSION || !iv || !tag || data === undefined) throw new Error('Unrecognised credential format.')
    const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(iv, 'base64'), { authTagLength: TAG_BYTES })
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')
  }
}
