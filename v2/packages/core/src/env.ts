// Environment settings for the API and the web app. The orchestrator applies the same rules in
// services/orchestrator/app/config.py; tests/env-cases.json is run against both, so change them together.

export type Env = Readonly<Record<string, string | undefined>>

export interface OAuthClient {
  clientId: string
  clientSecret: string
}

/** The GitHub App, for the tokens that read repositories (ADR 0009). */
export interface GitHubApp {
  appId: string
  privateKey: string
}

export interface AiSettings {
  baseUrl: string
  apiKey: string
  chatModel: string
  embeddingModel: string | null
  contextWindow: number | null
}

/** Settings every service can read. Optional features are null when they are not configured. */
export interface SharedConfig {
  apiUrl: string
  webUrl: string
  orchestratorUrl: string
  authMode: 'dev' | 'oauth'
  sessionSecret: string | null
  google: OAuthClient | null
  github: OAuthClient | null
  githubApp: GitHubApp | null
  githubWebhookSecret: string | null
  ai: AiSettings | null
  repoCredentialKey: string | null
}

export interface ApiConfig extends SharedConfig {
  databaseUrl: string
  orchestratorToken: string
}

/** The Ed25519 key the web app signs its calls to the API with. */
export interface SigningKey {
  kty: 'OKP'
  crv: 'Ed25519'
  kid: string
  x: string
  d: string
}

/** The public half, which is all the API needs. */
export type PublicSigningKey = Omit<SigningKey, 'd'>

/** Lists every problem at once. Names variables but never includes their values. */
export class EnvError extends Error {
  constructor(readonly problems: readonly string[]) {
    super(
      [
        'Invalid environment:',
        ...problems.map((problem) => `  - ${problem}`),
        'Set these in the environment or in v2/.env (start from v2/.env.example).',
      ].join('\n'),
    )
    this.name = 'EnvError'
  }
}

const POSTGRES_URL = /^postgres(ql)?:\/\/\S+$/
const HTTP_URL = /^https?:\/\/\S+$/
const POSITIVE_INTEGER = /^[1-9][0-9]*$/
// Plain http on this machine. Nothing may stand between the host and the port or path, such as user@ before it.
const LOCAL_HTTP_URL = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?(\/[^\s@\\]*)?$/

class Reader {
  readonly problems: string[] = []

  constructor(private readonly env: Env) {}

  /** The value, or null when it is missing or blank. */
  optional(name: string): string | null {
    return this.env[name]?.trim() || null
  }

  required(name: string): string {
    const value = this.optional(name)
    if (value === null) this.problems.push(`${name} is required.`)
    return value ?? ''
  }

  databaseUrl(): string {
    const value = this.required('DATABASE_URL')
    if (value && !POSTGRES_URL.test(value)) this.problems.push('DATABASE_URL must start with postgres://.')
    return value
  }

  url(name: string, fallback: string): string {
    const value = this.optional(name) ?? fallback
    if (!HTTP_URL.test(value)) this.problems.push(`${name} must start with http:// or https://.`)
    return value
  }

  /** Values that only work together: all of them, or null when none is set. */
  group<const Names extends readonly string[]>(label: string, names: Names): { [K in keyof Names]: string } | null {
    const values = names.map((name) => this.optional(name))
    if (values.every((value) => value === null)) return null
    names.forEach((name, i) => {
      if (values[i] === null) this.problems.push(`${name} is required because ${label} is partly configured.`)
    })
    return values.map((value) => value ?? '') as { [K in keyof Names]: string }
  }

  finish<T>(config: T): T {
    if (this.problems.length > 0) throw new EnvError(this.problems)
    return config
  }
}

function readOAuth(reader: Reader, label: string, prefix: string): OAuthClient | null {
  const values = reader.group(label, [`${prefix}_CLIENT_ID`, `${prefix}_CLIENT_SECRET`])
  return values && { clientId: values[0], clientSecret: values[1] }
}

function readGitHubApp(reader: Reader): GitHubApp | null {
  const values = reader.group('the GitHub App', ['GITHUB_APP_ID', 'GITHUB_APP_PRIVATE_KEY'])
  return values && { appId: values[0], privateKey: values[1] }
}

function readAi(reader: Reader): AiSettings | null {
  const values = reader.group('AI', ['AI_BASE_URL', 'AI_API_KEY', 'AI_CHAT_MODEL'])
  if (!values) return null
  const [baseUrl, apiKey, chatModel] = values
  if (baseUrl && !HTTP_URL.test(baseUrl)) reader.problems.push('AI_BASE_URL must start with http:// or https://.')
  const contextWindow = reader.optional('AI_CONTEXT_WINDOW')
  if (contextWindow !== null && !POSITIVE_INTEGER.test(contextWindow)) {
    reader.problems.push('AI_CONTEXT_WINDOW must be a positive whole number.')
  }
  return {
    baseUrl,
    apiKey,
    chatModel,
    embeddingModel: reader.optional('AI_EMBEDDING_MODEL'),
    contextWindow: contextWindow === null ? null : Number(contextWindow),
  }
}

/** Dev mode signs people in without a provider, so it only starts on a developer's own machine (ADR 0006). */
function checkDevMode(reader: Reader, webUrl: string): void {
  // Read in every mode, so that the list of variables the services read does not depend on the mode.
  const nodeEnv = reader.optional('NODE_ENV')
  if (reader.optional('AUTH_MODE') !== 'dev') return
  if (nodeEnv !== 'development' && nodeEnv !== 'test') {
    reader.problems.push('AUTH_MODE=dev needs NODE_ENV to be development or test.')
  }
  if (!LOCAL_HTTP_URL.test(webUrl)) {
    reader.problems.push('AUTH_MODE=dev needs WEB_URL to be http://localhost or http://127.0.0.1.')
  }
}

function readShared(reader: Reader): SharedConfig {
  const authMode = reader.optional('AUTH_MODE') ?? 'oauth'
  if (authMode !== 'dev' && authMode !== 'oauth') reader.problems.push('AUTH_MODE must be dev or oauth.')
  const apiUrl = reader.url('API_URL', 'http://127.0.0.1:4000')
  const webUrl = reader.url('WEB_URL', 'http://localhost:3000')
  const config: SharedConfig = {
    apiUrl,
    webUrl,
    orchestratorUrl: reader.url('ORCHESTRATOR_URL', 'http://127.0.0.1:4100'),
    authMode: authMode === 'dev' ? 'dev' : 'oauth',
    sessionSecret: reader.optional('AUTH_SESSION_SECRET'),
    google: readOAuth(reader, 'Google sign-in', 'GOOGLE'),
    github: readOAuth(reader, 'GitHub sign-in', 'GITHUB'),
    githubApp: readGitHubApp(reader),
    githubWebhookSecret: reader.optional('GITHUB_WEBHOOK_SECRET'),
    ai: readAi(reader),
    repoCredentialKey: reader.optional('REPO_CREDENTIAL_KEY'),
  }
  checkDevMode(reader, webUrl)
  return config
}

const ORCHESTRATOR_TOKEN_LENGTH = 32

/** The token is all that protects the orchestrator, so production does not start with one that can be guessed. */
function checkTokenStrength(reader: Reader, token: string): void {
  if (reader.optional('NODE_ENV') !== 'production') return
  if (token && token.length < ORCHESTRATOR_TOKEN_LENGTH) {
    reader.problems.push(
      `ORCHESTRATOR_TOKEN must be at least ${ORCHESTRATOR_TOKEN_LENGTH} characters in production (openssl rand -base64 32).`,
    )
  }
}

/** Settings of the API. Throws an EnvError when they are not usable. */
export function loadApiConfig(env: Env): ApiConfig {
  const reader = new Reader(env)
  const databaseUrl = reader.databaseUrl()
  const orchestratorToken = reader.required('ORCHESTRATOR_TOKEN')
  checkTokenStrength(reader, orchestratorToken)
  return reader.finish({ databaseUrl, orchestratorToken, ...readShared(reader) })
}

/** The AI settings alone, for tools that need nothing else (the memory reindex). Null when AI is not configured. */
export function loadAiSettings(env: Env): AiSettings | null {
  const reader = new Reader(env)
  return reader.finish(readAi(reader))
}

/** The database address alone, for tools that need nothing else (migrations and seed). */
export function loadDatabaseUrl(env: Env): string {
  const reader = new Reader(env)
  return reader.finish(reader.databaseUrl())
}

/** Settings of the web app, which uses neither the database nor the orchestrator token. */
export function loadWebConfig(env: Env): SharedConfig {
  const reader = new Reader(env)
  return reader.finish(readShared(reader))
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

// 32 bytes in base64url.
const KEY_PART = /^[\w-]{43}$/
const isKeyPart = (value: unknown): value is string => typeof value === 'string' && KEY_PART.test(value)

function readPublicKey(value: unknown): PublicSigningKey | null {
  if (!isObject(value) || value.kty !== 'OKP' || value.crv !== 'Ed25519') return null
  const { kid, x } = value
  return typeof kid === 'string' && kid && isKeyPart(x) ? { kty: 'OKP', crv: 'Ed25519', kid, x } : null
}

/** The key the web app signs with (AUTH_SIGNING_KEY), or null when it is not set. */
export function loadSigningKey(env: Env): SigningKey | null {
  const reader = new Reader(env)
  const text = reader.optional('AUTH_SIGNING_KEY')
  if (text === null) return null
  const value = parseJson(text)
  const key = readPublicKey(value)
  if (key && isObject(value) && isKeyPart(value.d)) return { ...key, d: value.d }
  reader.problems.push('AUTH_SIGNING_KEY must be a private Ed25519 key as JSON (run node scripts/auth-keys.mjs).')
  return reader.finish(null)
}

/** The public keys the API accepts (AUTH_JWKS), or null when it is not set. */
export function loadPublicKeys(env: Env): PublicSigningKey[] | null {
  const reader = new Reader(env)
  const text = reader.optional('AUTH_JWKS')
  if (text === null) return null
  const value = parseJson(text)
  const entries: unknown[] = isObject(value) && Array.isArray(value.keys) ? value.keys : []
  const keys = entries.map(readPublicKey).filter((key) => key !== null)
  if (entries.some((entry) => isObject(entry) && 'd' in entry)) {
    reader.problems.push('AUTH_JWKS must not contain a private key.')
  } else if (keys.length === 0 || keys.length !== entries.length) {
    reader.problems.push('AUTH_JWKS must be a JSON key set of public Ed25519 keys (run node scripts/auth-keys.mjs).')
  } else if (new Set(keys.map((key) => key.kid)).size !== keys.length) {
    reader.problems.push('AUTH_JWKS must give every key its own kid.')
  }
  return reader.finish(keys)
}

const IPV4 = /^((25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(\.(?!$)|$)){4}$/
const IPV6_GROUPS = /^([0-9a-f]{1,4}(:(?!$)|$))*$/i

/** 4, 6, or 0 for anything else. This package also runs in the browser, so it cannot use isIP of node:net. */
function ipVersion(address: string): 0 | 4 | 6 {
  if (IPV4.test(address)) return 4
  // A :: stands for one or more groups of zeros, once.
  const parts = address.split('::')
  if (parts.length > 2 || !parts.every((part) => IPV6_GROUPS.test(part))) return 0
  const groups = parts.flatMap((part) => part.split(':').filter(Boolean)).length
  return (parts.length === 2 ? groups < 8 : groups === 8) ? 6 : 0
}

/** An address such as 10.0.0.5, or a range such as 10.0.0.0/8. A range of every address would trust everyone. */
function isAddressRange(value: string): boolean {
  const [address = '', prefix, ...rest] = value.split('/')
  const version = ipVersion(address)
  if (version === 0 || rest.length > 0) return false
  return prefix === undefined || (/^[1-9]\d{0,2}$/.test(prefix) && Number(prefix) <= (version === 4 ? 32 : 128))
}

/**
 * The proxies in front of the API (TRUSTED_PROXIES), whose X-Forwarded-For says who is calling. Null when it is not set:
 * then the header is ignored.
 */
export function loadTrustedProxies(env: Env): string[] | null {
  const reader = new Reader(env)
  const text = reader.optional('TRUSTED_PROXIES')
  if (text === null) return null
  const proxies = text.split(',').map((proxy) => proxy.trim())
  if (!proxies.every(isAddressRange)) {
    reader.problems.push('TRUSTED_PROXIES must be IP addresses or ranges such as 10.0.0.0/8, separated by commas.')
  }
  return reader.finish(proxies)
}

/**
 * Whether the AI providers that admins add may be on a private network (AI_ALLOW_PRIVATE_ADDRESSES), such as a model
 * server in the office. The operator decides, because an admin could otherwise make the API call the services next to it.
 */
export function loadAllowPrivateAi(env: Env): boolean {
  const reader = new Reader(env)
  const text = reader.optional('AI_ALLOW_PRIVATE_ADDRESSES') ?? 'false'
  if (text !== 'true' && text !== 'false') reader.problems.push('AI_ALLOW_PRIVATE_ADDRESSES must be true or false.')
  return reader.finish(text === 'true')
}

// A character is at least one byte, so this many characters are at least this many bytes.
const SESSION_SECRET_LENGTH = 32

/**
 * In oauth mode nobody can stay signed in without these, so the service must not start (ADR 0006, Keys). The loaders
 * above leave them optional, because other services start without them.
 */
export function requireOauthSecrets(env: Env, service: 'web' | 'api'): void {
  const reader = new Reader(env)
  if ((reader.optional('AUTH_MODE') ?? 'oauth') !== 'oauth') return
  if (service === 'api') {
    reader.required('AUTH_JWKS')
  } else {
    const secret = reader.required('AUTH_SESSION_SECRET')
    if (secret && secret.length < SESSION_SECRET_LENGTH) {
      reader.problems.push('AUTH_SESSION_SECRET must be at least 32 characters (openssl rand -base64 32).')
    }
    reader.required('AUTH_SIGNING_KEY')
  }
  reader.finish(null)
}

/** The optional features that are switched off because their variables are not set. */
export function notConfigured(config: SharedConfig): string[] {
  const features: [string, unknown][] = [
    ['web sessions', config.sessionSecret],
    ['Google sign-in', config.google],
    ['GitHub sign-in', config.github],
    ['GitHub App', config.githubApp],
    ['GitHub webhooks', config.githubWebhookSecret],
    ['AI', config.ai],
    ['repo vault', config.repoCredentialKey],
  ]
  return features.filter(([, value]) => value === null).map(([name]) => name)
}
