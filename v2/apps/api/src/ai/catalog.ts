// What is known about the models of the known providers: what each is good at, how much text it takes and what it costs.
// Providers list only ids, so this is written by hand. A model that is missing here still works, and is shown by its id.
//
// Prices change. Compare all of them with the pages below, then change PRICES_CHECKED_ON.
//   https://platform.claude.com/docs/en/about-claude/pricing
//   https://developers.openai.com/api/docs/pricing
//   https://console.groq.com/docs/models
import type { AiModel, AiProviderKind } from '@adlc/contracts'

export const PRICES_CHECKED_ON = '2026-12-31'

interface KnownModel {
  name: string
  label: string
  description: string
  contextWindow: number
  /** For a million tokens in and out, in US dollars, at the normal rate. */
  price: readonly [input: number, output: number]
}

type KnownKind = Exclude<AiProviderKind, 'compatible'>

/** The most capable first. */
export const MODEL_CATALOG: Record<KnownKind, readonly KnownModel[]> = {
  anthropic: [
    {
      name: 'claude-fable-5-2',
      label: 'Claude Fable 5.2',
      description: 'The most capable one, for hard problems and long work with many steps.',
      contextWindow: 1_000_000,
      price: [8, 40],
    },
    {
      name: 'claude-opus-5-6',
      label: 'Claude Opus 5.6',
      description: 'Strong reasoning and good with tools. A good first choice.',
      contextWindow: 1_000_000,
      price: [4, 20],
    },
    {
      name: 'claude-sonnet-5-6',
      label: 'Claude Sonnet 5.6',
      description: 'Most of what Opus can do, for half the price.',
      contextWindow: 1_000_000,
      price: [2, 10],
    },
    {
      name: 'claude-haiku-5-5',
      label: 'Claude Haiku 5.5',
      description: 'Fast and cheap, for simple questions. Prompts over 100,000 tokens cost more.',
      contextWindow: 1_000_000,
      price: [0.1, 0.5],
    },
  ],
  openai: [
    {
      name: 'gpt-6.3-astra',
      label: 'GPT-6.3 Astra',
      description: 'For complex reasoning and hard coding tasks. Prompts over 272,000 tokens cost more.',
      contextWindow: 1_050_000,
      price: [8, 40],
    },
    {
      name: 'gpt-6.2-sol',
      label: 'GPT-6.2 Sol',
      description: 'For everyday coding and agents, between capability and cost.',
      contextWindow: 1_050_000,
      price: [2, 10],
    },
    {
      name: 'gpt-6.1-terra',
      label: 'GPT-6.1 Terra',
      description: 'Fast and efficient, with natural writing.',
      contextWindow: 1_050_000,
      price: [1, 5],
    },
    {
      name: 'gpt-6-luna',
      label: 'GPT-6 Luna',
      description: 'The cheapest one, for small tasks in large numbers.',
      contextWindow: 1_050_000,
      price: [0.1, 0.5],
    },
  ],
  groq: [
    {
      name: 'openai/gpt-oss-120b',
      label: 'GPT-OSS 120B',
      description: 'An open model with good reasoning, answered very fast.',
      contextWindow: 131_072,
      price: [0.33, 0.71],
    },
    {
      name: 'openai/gpt-oss-20b',
      label: 'GPT-OSS 20B',
      description: 'The smaller open model: faster and cheaper, with less depth.',
      contextWindow: 131_072,
      price: [0.17, 0.36],
    },
  ],
}

const everyModel = Object.values(MODEL_CATALOG).flat()

/** What to show about a model. Empty for one that is not in the catalog. */
export function describeModel(
  name: string,
  kind?: AiProviderKind,
): Pick<AiModel, 'label' | 'description' | 'contextWindow' | 'price'> {
  // Without a kind, or behind a compatible address, the name alone has to do.
  const models = kind && kind !== 'compatible' ? MODEL_CATALOG[kind] : everyModel
  // A provider may name a version by its date.
  const known = models.find((model) => model.name === name || model.name === name.replace(/-\d{8}$/, ''))
  if (!known) return {}
  const { label, description, contextWindow } = known
  const [input, output] = known.price
  return { label, description, contextWindow, price: { input, output, checkedOn: PRICES_CHECKED_ON } }
}

/** Providers list everything they have. These cannot hold a conversation. */
const NOT_FOR_CHAT =
  /embed|whisper|tts|speech|audio|realtime|transcri|moderation|safeguard|guard|dall-e|image|video|sora|davinci|babbage|computer-use/i

export const canChat = (name: string): boolean => !NOT_FOR_CHAT.test(name)
