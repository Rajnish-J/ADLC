// Credentials at rest (GitHub tokens, the keys of AI providers and of web search, the credentials of MCP servers, and the
// stored values of variables): AES-256-GCM with REPO_CREDENTIAL_KEY and a random IV per value, in an envelope that starts
// with its format version. A value is decrypted only to hand it to the service it is for.
//
// - `v2:` (written now): the table and the id of the row are authenticated with the value (#136). A value that someone
//   copies to another row, without the key, does not decrypt there.
// - `v1:` (read only): no binding. Code that reads one writes it again as `v2:` (see `needsRewrite`).
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const VERSION = 'v2'
const LEGACY_VERSION = 'v1'
const ALGORITHM = 'aes-256-gcm'
const IV_BYTES = 12
const TAG_BYTES = 16
// 32 bytes in base64.
const KEY = /^[A-Za-z0-9+/]{43}=$/

/** The tables that hold credentials. Each value is bound to one row of one of them. */
export type CredentialTable =
  'git_connections' | 'github_user_tokens' | 'ai_providers' | 'mcp_servers' | 'web_access' | 'stored_variables'

/** The row a value belongs to: its table, and its key (`user_id` of github_user_tokens, `org_id` of web_access, `id` of the others). */
export interface CredentialBinding {
  table: CredentialTable
  rowId: string
}

const additionalData = ({ table, rowId }: CredentialBinding) => Buffer.from(`${table}:${rowId}`, 'utf8')

/** Whether a stored value is in the old format, and should be written again with `encrypt`. */
export const needsRewrite = (stored: string): boolean => stored.startsWith(`${LEGACY_VERSION}:`)

export class CredentialCipher {
  private readonly key: Buffer

  constructor(keyMaterial: string) {
    if (!KEY.test(keyMaterial)) {
      throw new Error('REPO_CREDENTIAL_KEY must be 32 bytes in base64 (openssl rand -base64 32).')
    }
    this.key = Buffer.from(keyMaterial, 'base64')
  }

  encrypt(plain: string, binding: CredentialBinding): string {
    const iv = randomBytes(IV_BYTES)
    const cipher = createCipheriv(ALGORITHM, this.key, iv, { authTagLength: TAG_BYTES })
    cipher.setAAD(additionalData(binding))
    const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return [VERSION, ...[iv, cipher.getAuthTag(), data].map((part) => part.toString('base64'))].join(':')
  }

  /** Throws when the value was written with another key, for another row, or has been changed. */
  decrypt(stored: string, binding: CredentialBinding): string {
    const [version, iv, tag, data] = stored.split(':')
    if ((version !== VERSION && version !== LEGACY_VERSION) || !iv || !tag || data === undefined) {
      throw new Error('Unrecognised credential format.')
    }
    const decipher = createDecipheriv(ALGORITHM, this.key, Buffer.from(iv, 'base64'), { authTagLength: TAG_BYTES })
    if (version === VERSION) decipher.setAAD(additionalData(binding))
    decipher.setAuthTag(Buffer.from(tag, 'base64'))
    return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8')
  }
}
