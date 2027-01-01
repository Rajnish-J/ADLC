// The platform URL and the access token, from the browser or pasted. They are kept together in VS Code's secret storage and never in a
// setting: a repository can carry settings, and could send the token to another server.
import { ACCESS_TOKEN_PREFIX } from '@adlc/contracts'

export interface Credentials {
  /** The address of the API, without a slash at the end. */
  url: string
  /** The address of the web app, as the API gave it at sign-in. */
  webUrl: string
  token: string
  /** It was made for this computer in the browser, and nothing else uses it. */
  isOwn?: boolean
}

/** The part of VS Code's SecretStorage that is used. */
export interface Secrets {
  get(key: string): PromiseLike<string | undefined>
  store(key: string, value: string): PromiseLike<void>
  delete(key: string): PromiseLike<void>
}

export const CREDENTIALS_KEY = 'adlc.credentials'

const LOOPBACK = /^(localhost|127(\.\d{1,3}){3}|\[::1\])$/
const TOKEN = new RegExp(`^${ACCESS_TOKEN_PREFIX}[\\w-]+$`)

/** The URL in the form it is stored, or what is wrong with it. */
export function parsePlatformUrl(input: string): { url: string } | { problem: string } {
  const url = URL.parse(input.trim())
  if (!url || !/^https?:$/.test(url.protocol))
    return { problem: 'Enter a full address, such as https://api.example.com' }
  if (url.protocol === 'http:' && !LOOPBACK.test(url.hostname)) {
    return { problem: 'Use https. Plain http would send your token unencrypted, so it works only on this computer.' }
  }
  if (url.username || url.password) return { problem: 'Leave the user name and password out of the address.' }
  return { url: `${url.origin}${url.pathname}`.replace(/\/+$/, '') }
}

/** What is wrong with a token, or undefined. Only the API knows whether it still works. */
export function tokenProblem(input: string): string | undefined {
  return TOKEN.test(input.trim()) ? undefined : `A personal access token starts with ${ACCESS_TOKEN_PREFIX}`
}

export class CredentialStore {
  constructor(private readonly secrets: Secrets) {}

  /** Null when nobody signed in, or what is stored cannot be used. */
  async read(): Promise<Credentials | null> {
    const stored = await this.secrets.get(CREDENTIALS_KEY)
    if (stored === undefined) return null
    try {
      return usable(JSON.parse(stored))
    } catch {
      return null
    }
  }

  async write({ url, webUrl, token, isOwn }: Credentials): Promise<void> {
    await this.secrets.store(CREDENTIALS_KEY, JSON.stringify({ url, webUrl, token, ...(isOwn ? { isOwn } : {}) }))
  }

  async clear(): Promise<void> {
    await this.secrets.delete(CREDENTIALS_KEY)
  }
}

function usable(value: Partial<Record<keyof Credentials, unknown>> | null): Credentials | null {
  const { url, webUrl, token, isOwn } = value ?? {}
  if (typeof url !== 'string' || typeof webUrl !== 'string' || typeof token !== 'string') return null
  if ('problem' in parsePlatformUrl(url) || tokenProblem(token)) return null
  return { url, webUrl, token, ...(isOwn === true ? { isOwn } : {}) }
}
