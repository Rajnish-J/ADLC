// AI providers, without React.
import {
  AI_PROVIDER_LABELS,
  CreateAiProviderInputSchema,
  UpdateAiProviderInputSchema,
  type AiProvider,
  type AiProviderKind,
  type CreateAiProviderInput,
  type UpdateAiProviderInput,
} from '@adlc/contracts'
import { changedOnly, errorsOf, listOf, type FormResult } from '../../../../lib/forms.ts'
import { minute } from '../../../../lib/format.ts'

export interface ProviderValues {
  name: string
  kind: AiProviderKind
  baseUrl: string
  apiKey: string
  /** Separated by commas. */
  extraModels: string
}

export const valuesOf = (provider?: AiProvider): ProviderValues => ({
  name: provider?.name ?? '',
  kind: provider?.kind ?? 'anthropic',
  baseUrl: provider?.baseUrl ?? '',
  // The stored key never comes to the browser.
  apiKey: '',
  extraModels: provider?.extraModels.join(', ') ?? '',
})

const MESSAGES = {
  name: 'Give it a name of up to 60 characters.',
  kind: 'Pick a provider.',
  baseUrl: 'Give the address up to /v1, such as https://models.example.com/v1.',
  apiKey: 'Paste the whole key.',
  extraModels: 'Name up to 50 models, each of them once.',
}

export function toNewProvider(values: ProviderValues): FormResult<ProviderValues, CreateAiProviderInput> {
  const { name, kind, baseUrl, apiKey } = values
  const input = {
    // Most people have one of each, so its kind is name enough.
    name: name.trim() || (kind === 'compatible' ? '' : AI_PROVIDER_LABELS[kind]),
    kind,
    apiKey,
    extraModels: listOf(values.extraModels),
    ...(kind === 'compatible' ? { baseUrl: baseUrl.trim() } : {}),
  }
  const { data, error } = CreateAiProviderInputSchema.safeParse(input)
  return data ? { input: data } : { errors: errorsOf(error.issues, MESSAGES) }
}

/** Only what is different, so that saving without a change does nothing. An empty key keeps the stored one. */
export function toProviderChange(
  values: ProviderValues,
  provider: AiProvider,
): FormResult<ProviderValues, UpdateAiProviderInput> {
  const next = {
    name: values.name.trim(),
    extraModels: listOf(values.extraModels),
    ...(provider.kind === 'compatible' ? { baseUrl: values.baseUrl.trim().replace(/\/+$/, '') } : {}),
  }
  const input = { ...changedOnly(next, provider), ...(values.apiKey ? { apiKey: values.apiKey } : {}) }
  const { data, error } = UpdateAiProviderInputSchema.safeParse(input)
  if (data) return { input: data }
  const moved = input.baseUrl !== undefined && input.apiKey === undefined
  return {
    errors: errorsOf(error.issues, {
      ...MESSAGES,
      apiKey: moved ? 'Give the key again when you change the address.' : MESSAGES.apiKey,
    }),
  }
}

export type ProviderState = 'off' | 'not tested' | 'works' | 'problem'

export const stateOf = ({ enabled, lastTest }: Pick<AiProvider, 'enabled' | 'lastTest'>): ProviderState =>
  !enabled ? 'off' : !lastTest ? 'not tested' : lastTest.ok ? 'works' : 'problem'

/** What came out of the last test, as a sentence. */
export function testText({ lastTest }: Pick<AiProvider, 'lastTest'>): string {
  if (!lastTest) return 'Nobody has tested the key yet.'
  const { at, ok, problem, models } = lastTest
  return ok ? `Tested ${minute(at)}: it works and lists ${models} models.` : `Tested ${minute(at)}: ${problem}`
}
