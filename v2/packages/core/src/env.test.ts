import { readFileSync } from 'node:fs'
import { parseEnv } from 'node:util'
import {
  EnvError,
  loadAiSettings,
  loadApiConfig,
  loadDatabaseUrl,
  loadPublicKeys,
  loadSigningKey,
  loadWebConfig,
  notConfigured,
  requireOauthSecrets,
  type Env,
} from '@adlc/core/env'
import { describe, expect, it } from 'vitest'

interface Case {
  name: string
  env: Record<string, string>
  problems: string[]
  notConfigured?: string[]
}

const read = (path: string) => readFileSync(new URL(`../../../${path}`, import.meta.url), 'utf8')
// Shared with services/orchestrator/tests/test_config.py.
const cases: Case[] = JSON.parse(read('tests/env-cases.json'))
const required = { DATABASE_URL: 'postgres://u:p@db/db', ORCHESTRATOR_TOKEN: 't' }

function problemsOf(load: () => unknown): readonly string[] {
  try {
    load()
  } catch (error) {
    if (error instanceof EnvError) return error.problems
    throw error
  }
  return []
}

describe('loadApiConfig', () => {
  it.each(cases)('$name', ({ env, problems, notConfigured: expected }) => {
    expect(problemsOf(() => loadApiConfig(env))).toEqual(problems)
    if (problems.length === 0) expect(notConfigured(loadApiConfig(env))).toEqual(expected)
  })

  it('reads values and applies defaults', () => {
    const ai = { AI_BASE_URL: 'http://localhost:11434/v1', AI_API_KEY: 'k', AI_CHAT_MODEL: 'chat' }
    expect(
      loadApiConfig({
        ...required,
        ...ai,
        AI_CONTEXT_WINDOW: '128000',
        GOOGLE_CLIENT_ID: 'g',
        GOOGLE_CLIENT_SECRET: 's',
      }),
    ).toEqual({
      databaseUrl: 'postgres://u:p@db/db',
      orchestratorToken: 't',
      apiUrl: 'http://127.0.0.1:4000',
      webUrl: 'http://localhost:3000',
      orchestratorUrl: 'http://127.0.0.1:4100',
      authMode: 'oauth',
      sessionSecret: null,
      google: { clientId: 'g', clientSecret: 's' },
      github: null,
      githubApp: null,
      githubWebhookSecret: null,
      ai: {
        baseUrl: 'http://localhost:11434/v1',
        apiKey: 'k',
        chatModel: 'chat',
        embeddingModel: null,
        contextWindow: 128000,
      },
      repoCredentialKey: null,
    })
  })

  it('does not leak values in the error', () => {
    expect(() => loadApiConfig({ DATABASE_URL: 'mysql://u:hunter2@db/db' })).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('hunter2') }),
    )
  })
})

it('the web app needs neither the database nor the orchestrator token', () => {
  expect(problemsOf(() => loadWebConfig({}))).toEqual([])
  expect(problemsOf(() => loadWebConfig({ AUTH_MODE: 'entra' }))).toEqual(['AUTH_MODE must be dev or oauth.'])
})

it('migrations and seed need only the database address', () => {
  expect(loadDatabaseUrl({ DATABASE_URL: 'postgres://u:p@db/db' })).toBe('postgres://u:p@db/db')
  expect(problemsOf(() => loadDatabaseUrl({}))).toEqual(['DATABASE_URL is required.'])
})

describe('.env.example', () => {
  const example = parseEnv(read('.env.example'))

  it('works as it is', () => {
    expect(loadApiConfig(example).authMode).toBe('dev')
  })

  it('lists exactly the variables the services and Docker Compose read', () => {
    const used = new Set(read('docker-compose.yml').match(/POSTGRES_\w+(?=:-)/g))
    const recording: Env = new Proxy(cases.find(({ name }) => name === 'everything set')!.env, {
      get(target, name: string) {
        used.add(name)
        return target[name]
      },
    })
    loadApiConfig(recording)
    loadSigningKey(recording)
    loadPublicKeys(recording)
    expect(Object.keys(example).sort()).toEqual([...used].sort())
  })
})

it('requires the session secrets of each service in oauth mode only', () => {
  expect(problemsOf(() => requireOauthSecrets({}, 'web'))).toEqual([
    'AUTH_SESSION_SECRET is required.',
    'AUTH_SIGNING_KEY is required.',
  ])
  expect(problemsOf(() => requireOauthSecrets({ AUTH_SESSION_SECRET: 'short', AUTH_SIGNING_KEY: 'k' }, 'web'))).toEqual(
    ['AUTH_SESSION_SECRET must be at least 32 characters (openssl rand -base64 32).'],
  )
  expect(problemsOf(() => requireOauthSecrets({ AUTH_MODE: 'oauth' }, 'api'))).toEqual(['AUTH_JWKS is required.'])
  expect(() => requireOauthSecrets({ AUTH_JWKS: '{}' }, 'api')).not.toThrow()
  expect(() => requireOauthSecrets({ AUTH_MODE: 'dev' }, 'web')).not.toThrow()
  expect(() => requireOauthSecrets({ AUTH_MODE: 'dev' }, 'api')).not.toThrow()
})

describe('loadAiSettings', () => {
  const ai = { AI_BASE_URL: 'http://localhost:11434/v1', AI_API_KEY: 'k', AI_CHAT_MODEL: 'chat' }

  it('needs only the AI variables, and gives null without them', () => {
    expect(loadAiSettings({})).toBeNull()
    expect(loadAiSettings({ ...ai, AI_EMBEDDING_MODEL: 'embed' })).toMatchObject({ embeddingModel: 'embed' })
  })

  it('refuses a partly configured provider', () => {
    expect(problemsOf(() => loadAiSettings({ AI_API_KEY: 'k' }))).toHaveLength(2)
  })
})
