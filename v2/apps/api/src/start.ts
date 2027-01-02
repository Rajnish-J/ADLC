// Starts the API with the settings of the environment. They are checked first, so that a bad one stops it.
import { SIGN_IN_METHODS } from '@adlc/contracts'
import { redactSecrets } from '@adlc/core'
import {
  loadAllowPrivateAi,
  loadApiConfig,
  loadPublicKeys,
  loadTrustedProxies,
  notConfigured,
  requireOauthSecrets,
} from '@adlc/core/env'
import { createAiClient } from './ai/client.js'
import { buildApp, type AppOptions } from './app.js'
import { CodeIndexRunner } from './context/jobs.js'
import { openDb } from './db/client.js'
import { EventBus } from './events/bus.js'
import { healthProbes } from './health.js'
import { OrchestratorClient } from './orchestrator/client.js'
import { CredentialCipher } from './repos/cipher.js'
import { GitHubClient } from './repos/github.js'
import { RepoSyncRunner } from './repos/jobs.js'

const PORT = 4000

/**
 * Requests are logged without their headers. Should a log line ever hold them, the credentials are left out, and so is
 * anything that looks like a secret.
 */
const LOGGER = {
  level: 'info',
  redact: ['req.headers.authorization', 'req.headers.cookie'],
  hooks: { streamWrite: redactSecrets },
}

/**
 * Throws an EnvError when a setting is missing or wrong.
 * @param more What no setting decides. Only the browser tests give something.
 */
export async function startApi(
  host: string,
  { githubFetch, ...more }: Pick<AppOptions, 'allowPrivateMcp'> & { githubFetch?: typeof fetch } = {},
): Promise<void> {
  const config = loadApiConfig(process.env)
  requireOauthSecrets(process.env, 'api')
  const publicKeys = loadPublicKeys(process.env)
  const trustedProxies = loadTrustedProxies(process.env)
  const allowPrivateAi = loadAllowPrivateAi(process.env)
  const missing = notConfigured(config)
  if (!publicKeys) missing.push('sign-in keys')
  const { db, close } = openDb(config.databaseUrl)
  const bus = new EventBus()
  const orchestrator = { url: config.orchestratorUrl, token: config.orchestratorToken }
  const provider = {
    db,
    bus,
    github: new GitHubClient({ app: config.githubApp, ...(githubFetch ? { fetch: githubFetch } : {}) }),
    cipher: config.repoCredentialKey ? new CredentialCipher(config.repoCredentialKey) : null,
  }
  const codeIndex = new CodeIndexRunner({ ...provider, ai: createAiClient(config.ai) })
  const repoSync = new RepoSyncRunner({
    ...provider,
    orchestrator: new OrchestratorClient(orchestrator),
    userAuth: config.github && {
      client: config.github,
      redirectUri: new URL('/api/auth/github/connect/callback', config.webUrl).href,
    },
    onSynced: (repositoryId) => codeIndex.follow(repositoryId),
  })
  const app = buildApp(
    publicKeys ? { db, publicKeys, issuer: config.webUrl, devSignIn: config.authMode === 'dev' } : undefined,
    {
      logger: LOGGER,
      health: healthProbes(db, config.orchestratorUrl),
      orchestrator,
      ai: config.ai,
      cipher: provider.cipher,
      allowPrivateAi,
      repoSync,
      codeIndex,
      githubWebhookSecret: config.githubWebhookSecret,
      bus,
      trustedProxies,
      signIn:
        config.authMode === 'dev'
          ? ['dev']
          : SIGN_IN_METHODS.filter((method) => method !== 'dev' && config[method] !== null),
      ...more,
    },
  )
  app.addHook('onClose', close)
  if (missing.length > 0) app.log.info(`Not configured (optional): ${missing.join(', ')}`)
  await app.listen({ host, port: PORT })
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => void app.close())
}
