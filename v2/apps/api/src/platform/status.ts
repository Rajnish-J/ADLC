// What is set up on this platform and whether it answers, for organization admins. Only states and numbers leave this file:
// why something does not work can hold an address or a key, so it is never passed on.
import { actorFor, type Me, type PartState, type PlatformStatus, type SignInMethod } from '@adlc/contracts'
import { AiError } from '../ai/errors.js'
import type { AiClient } from '../ai/client.js'
import { providersOf, type ProviderRow } from '../ai/providers.js'
import { assertCan } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { stateOf, TIMEOUT_MS, type HealthProbes } from '../health.js'
import { FAILURE_LIMIT, ROUTE_LIMITS, USER_LIMIT } from '../rateLimit.js'
import type { GitHubClient } from '../repos/github.js'

export interface StatusDeps {
  db: Db
  /** Null without an orchestrator, as in some tests. */
  health: HealthProbes | null
  signIn: SignInMethod[]
  /** The provider of the AI_* settings. */
  ai: Pick<AiClient, 'listModels' | 'embeddingModel' | 'embeddingsAvailable'> | null
  github: Pick<GitHubClient, 'hasApp' | 'checkApp'> | null
  hasVault: boolean
  hasWebhooks: boolean
  timeoutMs?: number
}

const isSet = (value: boolean): PartState => (value ? 'set_up' : 'missing')

/** Some providers have no list of models. One that says so works. */
async function answers(ai: Pick<AiClient, 'listModels'>): Promise<void> {
  try {
    await ai.listModels()
  } catch (error) {
    if (!(error instanceof AiError && error.status === 404)) throw error
  }
}

export async function platformStatus(deps: StatusDeps, me: Me): Promise<PlatformStatus> {
  assertCan(actorFor(me.user), 'org.manage')
  const { db, health, signIn, ai, github, hasVault, hasWebhooks, timeoutMs = TIMEOUT_MS } = deps
  const tried = async (probe: (() => Promise<unknown>) | null | undefined | false): Promise<PartState> =>
    probe ? ((await stateOf(probe, timeoutMs)) === 'up' ? 'works' : 'down') : 'missing'
  const added: { rows: ProviderRow[] | null } = { rows: null }
  const [database, orchestrator, ownProvider, app] = await Promise.all([
    tried(health?.database),
    tried(health?.orchestrator),
    tried(ai && (() => answers(ai))),
    tried(github?.hasApp && (() => github.checkApp())),
    // Without the vault their keys cannot be read, so they do nothing.
    hasVault &&
      stateOf(async () => {
        added.rows = await providersOf(db, me.organization.id)
      }, timeoutMs),
  ])
  const providers = added.rows ?? []
  const usable = providers.filter(({ enabled, testProblem }) => enabled && testProblem === null)
  const embeddings = ai && ai.embeddingModel !== null && (ai.embeddingsAvailable ? 'set_up' : 'down')
  return {
    parts: [
      { id: 'database', state: database },
      { id: 'orchestrator', state: orchestrator },
      { id: 'sign_in', state: isSet(signIn.length > 0) },
      { id: 'vault', state: isSet(hasVault) },
      { id: 'ai', state: ownProvider === 'missing' ? isSet(usable.length > 0) : ownProvider },
      { id: 'embeddings', state: embeddings || 'missing' },
      { id: 'github_app', state: app },
      { id: 'github_webhooks', state: isSet(hasWebhooks) },
    ],
    signIn,
    aiProviders: added.rows && {
      added: providers.length,
      failed: providers.filter(({ testProblem }) => testProblem !== null).length,
    },
    limits: Object.entries({ all: USER_LIMIT, failures: FAILURE_LIMIT, ...ROUTE_LIMITS }).map(
      ([id, { max, seconds }]) => ({ id, max, seconds }),
    ),
    checkedAt: new Date().toISOString(),
  }
}
