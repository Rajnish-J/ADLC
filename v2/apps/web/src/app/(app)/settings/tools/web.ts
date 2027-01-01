// The form for web access, without React.
import {
  UpdateWebAccessInputSchema,
  type UpdateWebAccessInput,
  type WebAccess,
  type WebSearchProvider,
} from '@adlc/contracts'
import { changedOnly, errorsOf, type FormResult } from '../../../../lib/forms.ts'

export const SEARCHES: Record<WebSearchProvider, { label: string; keyUrl: string }> = {
  brave: { label: 'Brave Search', keyUrl: 'https://api-dashboard.search.brave.com/app/keys' },
  tavily: { label: 'Tavily', keyUrl: 'https://app.tavily.com/home' },
}

export interface WebValues {
  /** One on each line, or separated by commas. */
  domains: string
  search: WebSearchProvider | 'none'
  key: string
}

export const webValuesOf = ({ allowedDomains, searchProvider }: WebAccess): WebValues => ({
  domains: allowedDomains.join('\n'),
  search: searchProvider ?? 'none',
  // The stored key never comes to the browser.
  key: '',
})

const MESSAGES: Record<keyof WebValues, string> = {
  domains: 'Write up to 100 domains, each on its own line, such as example.com. Leave out https:// and the path.',
  search: '',
  key: 'Paste the whole key. It has no spaces.',
}

/** What the API takes: only what is different from before. */
export function toWebChange(
  { domains, search, key }: WebValues,
  before: WebAccess,
): FormResult<WebValues, UpdateWebAccessInput> {
  const isOther = search !== (before.searchProvider ?? 'none')
  // A key belongs to one provider, so another one needs a new key.
  const isNewKey = search !== 'none' && (isOther || key.trim() !== '')
  const result = UpdateWebAccessInputSchema.safeParse({
    allowedDomains: domains.split(/[\s,]+/).filter(Boolean),
    ...(isNewKey ? { search: { provider: search, key } } : isOther ? { search: null } : {}),
  })
  if (!result.success) {
    const placed = result.error.issues.map(({ path }) => ({ path: path[0] === 'search' ? ['key'] : ['domains'] }))
    return { errors: errorsOf<WebValues>(placed, MESSAGES) }
  }
  const { search: found, ...rest } = result.data
  return { input: { ...changedOnly(rest, before), ...(found !== undefined && { search: found }) } }
}
