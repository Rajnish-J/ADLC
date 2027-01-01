// The models to pick from, without React.
import type { AiModel, AiModels } from '@adlc/contracts'

export interface ModelOption {
  /** Null for the default one. */
  id: string | null
  label: string
  description: string | null
  /** Context size and price, in words. */
  facts: string[]
  /** Why it cannot be picked. */
  problem: string | null
}

export interface ModelGroup {
  value: string
  items: ModelOption[]
}

/** The id of a stored provider is only in the way of a person. */
const OF_PROVIDER = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\//
export const nameOf = (id: string) => id.replace(OF_PROVIDER, '')

/** The names people know the models by. */
export const modelLabels = ({ models }: AiModels) =>
  new Map(models.flatMap(({ id, label }) => (label ? [[id, label] as const] : [])))

const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumSignificantDigits: 3 })
/** Dollars, with cents only when there are some. */
const dollars = (amount: number) => `$${Number.isInteger(amount) ? amount : amount.toFixed(2)}`

const optionOf = ({ id, label, description, contextWindow, price, problem }: AiModel): ModelOption => ({
  id,
  label: label ?? nameOf(id),
  description: description ?? null,
  facts: [
    ...(contextWindow ? [`${compact.format(contextWindow)} context`] : []),
    ...(price ? [`${dollars(price.input)} in, ${dollars(price.output)} out`] : []),
  ],
  problem: problem ?? null,
})

/** The default first, then the models by provider. */
export function groupsOf({ models, defaultModel }: AiModels): ModelGroup[] {
  const standard = models.find(({ id }) => id === defaultModel)
  const groups = new Map<string, ModelGroup>()
  for (const model of models) {
    // Names are unique in an organization, so only one of them can be called like this one.
    const key = model.provider?.id ?? ''
    if (!groups.has(key)) groups.set(key, { value: model.provider?.name ?? 'This server', items: [] })
    groups.get(key)!.items.push(optionOf(model))
  }
  const first = standard && { ...optionOf(standard), id: null, label: `Default (${optionOf(standard).label})` }
  return [...(first ? [{ value: 'Default', items: [first] }] : []), ...groups.values()]
}

/** Whether every word is somewhere in the name, the id, the provider or the description. */
export function isMatch({ id, label, description }: ModelOption, provider: string, query: string): boolean {
  const text = [id && nameOf(id), label, description, provider].join(' ').toLowerCase()
  return query
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
}

/** Since when the prices are known, or null when no model has one. */
export const pricesFrom = ({ models }: AiModels): string | null =>
  models.find(({ price }) => price)?.price?.checkedOn ?? null

/** Why the model of a chat cannot answer. Null when it can. */
export function problemWith({ models }: AiModels, id: string | null): string | null {
  if (id === null) return null
  const model = models.find((one) => one.id === id)
  if (model) return model.problem ?? null
  // Without a list from the provider, only its default model is known. Others may work.
  const listed = models.filter(({ provider }) => !provider).length > 1
  if (!OF_PROVIDER.test(id) && !listed) return null
  return `The model of this chat, ${nameOf(id)}, is no longer available.`
}
