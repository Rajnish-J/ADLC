// Which models there are, and which provider a model belongs to. The AI_* settings are one provider, and organization
// admins can add others (ADR 0016).
import type { AiModel, AiModels } from '@adlc/contracts'
import type { FastifyBaseLogger } from 'fastify'
import { HttpError } from '../errors.js'
import { canChat, describeModel, MODEL_CATALOG } from './catalog.js'
import { notConfigured, type AiClient } from './client.js'
import { clientFor, providersOf, type ProviderDeps, type ProviderRow } from './providers.js'

/** `<id of a stored provider>/<model>`. Anything else is a model of the AI_* settings, also with a slash in its name. */
const STORED = /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(.+)$/s

const OWN_MODELS_MS = 10 * 60_000

export interface ChosenModel {
  /** Sends the requests. Its `chatModel` is the chosen one. */
  ai: AiClient
  /** The name the provider knows. */
  model: string
  /** The id as a chat keeps it. */
  id: string
}

/** The models of a stored provider that can chat, with what is known about them. */
function modelsOf(row: ProviderRow): AiModel[] {
  const { id, name, kind, foundModels, extraModels, testProblem } = row
  const known = kind === 'compatible' ? [] : MODEL_CATALOG[kind].map((model) => model.name)
  // Its own list is right about what there is. Before the first test, the catalog has to do.
  const listed = foundModels.length > 0 ? foundModels.filter(canChat).sort() : known
  const rank = (model: string) => {
    const place = known.indexOf(model.replace(/-\d{8}$/, ''))
    return place === -1 ? known.length : place
  }
  const names = [...new Set([...listed.sort((a, b) => rank(a) - rank(b)), ...extraModels])]
  return names.map((model) => ({
    id: `${id}/${model}`,
    ...describeModel(model, kind),
    provider: { id, name, kind },
    ...(testProblem === null ? {} : { problem: testProblem }),
  }))
}

export class ModelSource {
  constructor(
    private readonly deps: ProviderDeps,
    /** The provider of the AI_* settings. */
    readonly fallback: AiClient | null,
  ) {}

  private stored = async (orgId: string) => (await providersOf(this.deps.db, orgId)).filter(({ enabled }) => enabled)

  private own: { models: Promise<string[]>; until: number } | null = null

  /** The models of the AI_* settings. They hardly ever change, and an answer should not wait for the list. */
  private ownModels(log: FastifyBaseLogger): Promise<string[]> {
    if (!this.fallback) return Promise.resolve([])
    if (!this.own || this.own.until < Date.now()) {
      this.own = { models: fallbackModels(this.fallback, log), until: Date.now() + OWN_MODELS_MS }
    }
    return this.own.models
  }

  /** Every model a person of the organization can pick. */
  async list(orgId: string, log: FastifyBaseLogger): Promise<AiModels> {
    const stored = this.deps.cipher ? await this.stored(orgId) : []
    const own = this.fallback ? await fallbackModels(this.fallback, log) : []
    const models = [...own.map((id): AiModel => ({ id, ...describeModel(id) })), ...stored.flatMap(modelsOf)]
    return {
      configured: models.some(({ problem }) => !problem),
      models,
      defaultModel: this.fallback?.chatModel ?? models.find(({ problem }) => !problem)?.id ?? null,
      contextWindow: this.fallback?.contextWindow ?? null,
    }
  }

  /** The id of a model that is known by its plain name, as an agent asks for it. Null when no provider here has it. */
  async find(orgId: string, name: string, log: FastifyBaseLogger): Promise<string | null> {
    const stored = this.deps.cipher ? (await this.stored(orgId)).flatMap(modelsOf) : []
    const found = stored.find(({ id, problem }) => !problem && (id === name || id.endsWith(`/${name}`)))
    if (found) return found.id
    return this.fallback && (await fallbackModels(this.fallback, log)).includes(name) ? name : null
  }

  /**
   * The cheapest model that is known of the same provider, for small work around an answer. Without a known price it is
   * the model of the answer itself.
   */
  async cheapest(orgId: string, id: string | null, log: FastifyBaseLogger): Promise<ChosenModel> {
    const chosen = await this.choose(orgId, id)
    const providerId = STORED.exec(chosen.id)?.[1]
    const row = providerId && (await providersOf(this.deps.db, orgId)).find((provider) => provider.id === providerId)
    const models = row
      ? modelsOf(row)
      : (await this.ownModels(log)).map((name) => ({ id: name, ...describeModel(name) }))
    const priced = models.flatMap(({ id: model, price }) =>
      price ? [{ model, price: price.input + price.output }] : [],
    )
    const own = priced.find(({ model }) => model === chosen.id)
    const cheap = priced.sort((a, b) => a.price - b.price)[0]
    return own && cheap && cheap.price < own.price ? this.choose(orgId, cheap.model) : chosen
  }

  /** Like `choose`, but only a model that `list` has. For ids that come from a program and not from a saved choice. */
  async chooseListed(orgId: string, id: string | null, log: FastifyBaseLogger): Promise<ChosenModel> {
    if (id !== null) {
      const listed = STORED.test(id)
        ? (await this.stored(orgId)).flatMap(modelsOf).some((model) => model.id === id)
        : (await this.ownModels(log)).includes(id)
      if (!listed) throw unavailable('ADLC does not have this model.')
    }
    return this.choose(orgId, id)
  }

  /** The provider and the model behind an id. Null: the default one. Throws when there is none, or it is gone. */
  async choose(orgId: string, id: string | null): Promise<ChosenModel> {
    const [, providerId, model] = (id && STORED.exec(id)) || []
    if (id && providerId && model) {
      const row = (await providersOf(this.deps.db, orgId)).find((provider) => provider.id === providerId)
      if (!row) throw unavailable('The provider of this model was removed.')
      if (!row.enabled) throw unavailable(`${row.name} is switched off.`)
      return { ai: clientFor(this.deps, row, model), model, id }
    }
    if (this.fallback) {
      const name = id ?? this.fallback.chatModel
      return { ai: this.fallback, model: name, id: name }
    }
    // The settings that had this model are gone, but there may be stored providers.
    const first = this.deps.cipher ? (await this.stored(orgId)).flatMap(modelsOf).find(({ problem }) => !problem) : null
    if (!first) throw notConfigured()
    if (id) throw unavailable('The provider of this model was removed.')
    return this.choose(orgId, first.id)
  }
}

const unavailable = (reason: string) => new HttpError(409, 'model_unavailable', `${reason} Pick another model.`)

/**
 * The models of the AI_* settings. The provider's list may be missing or unreachable, so AI_CHAT_MODEL is always on it.
 * The embedding model cannot chat, so it is left out.
 */
async function fallbackModels(ai: AiClient, log: FastifyBaseLogger): Promise<string[]> {
  let listed: string[] = []
  try {
    listed = await ai.listModels()
  } catch (error) {
    log.warn(
      { failure: error instanceof Error ? error.message : 'unknown error' },
      'No model list from the AI provider',
    )
  }
  const ids = new Set(listed)
  if (ai.embeddingModel) ids.delete(ai.embeddingModel)
  ids.add(ai.chatModel)
  return [...ids].sort()
}
