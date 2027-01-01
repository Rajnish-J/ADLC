// Searches the web with Brave or Tavily. The organization brings its own key.
import type { WebSearchProvider } from '@adlc/contracts'
import { guardedFetch } from '../net/guardedFetch.js'
import { plainText } from './markdown.js'
import { bodyOf, isAllowed, WebProblem, withLimits, type WebOptions } from './page.js'

export const MAX_RESULTS = 10
const MAX_TEXT_CHARS = 500

const URLS = {
  brave: 'https://api.search.brave.com/res/v1/web/search',
  tavily: 'https://api.tavily.com/search',
}
const NAMES: Record<WebSearchProvider, string> = { brave: 'Brave', tavily: 'Tavily' }

export interface SearchResult {
  title: string
  url: string
  text: string
}

interface Found {
  title?: unknown
  url?: unknown
  /** Brave has the first one, Tavily the second. */
  description?: unknown
  content?: unknown
}

export interface SearchInput {
  provider: WebSearchProvider
  key: string
  query: string
  count: number
  domains: readonly string[]
}

export async function searchWeb(
  { provider, key, query, count, domains }: SearchInput,
  options: WebOptions = {},
  signal?: AbortSignal,
): Promise<SearchResult[]> {
  const name = NAMES[provider]
  const base = (options.searchUrls ?? URLS)[provider]
  return withLimits(signal, options, name, async (stop) => {
    const common = { accept: 'application/json', 'user-agent': 'ADLC' }
    // More than asked for: some may be on domains that are not allowed.
    const wanted = domains.length > 0 ? 20 : count
    const response =
      provider === 'brave'
        ? await guardedFetch(
            `${base}?${new URLSearchParams({ q: query, count: String(wanted) })}`,
            { headers: { ...common, 'x-subscription-token': key }, signal: stop },
            options.guard,
          )
        : await guardedFetch(
            base,
            {
              method: 'POST',
              headers: { ...common, 'content-type': 'application/json', authorization: `Bearer ${key}` },
              body: JSON.stringify({ query, max_results: wanted, include_domains: domains }),
              signal: stop,
            },
            options.guard,
          )
    if (!response.ok) {
      await response.body?.cancel()
      const { status } = response
      if (status === 401 || status === 403) {
        throw new WebProblem(`${name} refused the key. An organization admin has to replace it.`)
      }
      if (status === 429) throw new WebProblem(`${name} gets too many requests right now. Try again in a minute.`)
      // Its own words could repeat the key.
      throw new WebProblem(`${name} answered with the status ${status}.`)
    }
    let found: unknown
    try {
      const body = JSON.parse((await bodyOf(response)).bytes.toString('utf8')) as Record<string, unknown>
      found = provider === 'brave' ? ((body.web as { results?: unknown } | undefined)?.results ?? []) : body.results
    } catch {
      found = null
    }
    if (!Array.isArray(found)) throw new WebProblem(`${name} gave an answer that cannot be read.`)
    const text = (value: unknown) => (typeof value === 'string' ? plainText(value) : '')
    return (found as (Found | null)[])
      .flatMap((one): SearchResult[] => {
        const url = typeof one?.url === 'string' && URL.canParse(one.url) ? new URL(one.url) : null
        if (!url || !/^https?:$/.test(url.protocol) || !isAllowed(url, domains)) return []
        const said = text(one!.description ?? one!.content).slice(0, MAX_TEXT_CHARS)
        return [{ title: text(one!.title) || url.href, url: url.href, text: said }]
      })
      .slice(0, count)
  })
}
