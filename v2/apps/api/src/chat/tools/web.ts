// Reading a web page and searching the web. Both are off until an organization admin switches web access on, and every
// assistant has them then. What they return was written by strangers, and the prompt says so.
import { z } from 'zod'
import { searchKeyOf, webAccessOf, type WebAccessRow } from '../../web/access.js'
import { readPage, WebProblem } from '../../web/page.js'
import { MAX_RESULTS, searchWeb } from '../../web/search.js'
import { FETCH_URL, WEB_SEARCH } from '../../tools/switches.js'
import { readTool, type ChatTool, type ToolContext } from './tool.js'

const MAX_PAGE_CHARS = 20_000
/** As JSON, where a quote or a new line takes two. The engine would cut off more, and the end of the JSON with it. */
const MAX_JSON_CHARS = 22_000

async function accessOf({ deps, caller }: ToolContext): Promise<WebAccessRow> {
  const row = await webAccessOf(deps.db, caller.me.organization.id)
  if (!row?.enabled) throw new WebProblem('Web access is switched off.')
  return row
}

/** As much of a page from a place on as fits in one result. */
function partOf(text: string, start: number): string {
  let part = text.slice(start, start + MAX_PAGE_CHARS)
  while (JSON.stringify(part).length > MAX_JSON_CHARS) part = part.slice(0, Math.floor(part.length * 0.8))
  return part
}

const fetchUrl = readTool({
  name: FETCH_URL,
  label: 'Read a web page',
  description:
    'Reads a page on the public internet and returns its text as Markdown. Use it for an address that the person named or that a search found. Long pages come in parts: read on with the start that the result names. It sends only the address, so never put anything about the project or a person into it.',
  input: z.strictObject({
    url: z.string().trim().min(1).max(2_000).describe('The whole address, with https://.'),
    start: z.int().min(0).default(0).describe('The character to start with, from the last result.'),
  }),
  async run(context, { url, start }) {
    const { allowedDomains } = await accessOf(context)
    const page = await readPage(url, allowedDomains, context.deps.web, context.signal)
    const textFromPage = partOf(page.text, start)
    const end = start + textFromPage.length
    return {
      url: page.url,
      title: page.title.slice(0, 300),
      textFromPage,
      ...(end < page.text.length
        ? { goOnWithStart: end }
        : page.isCut
          ? { note: 'The rest is too long to read.' }
          : {}),
    }
  },
})

const webSearch = readTool({
  name: WEB_SEARCH,
  label: 'Search the web',
  description:
    'Searches the web and returns titles, addresses and short texts. Read a page with fetch_url before you rely on it. The words go to a search company, so never put anything private about the project or a person into them.',
  input: z.strictObject({
    query: z.string().trim().min(1).max(400),
    count: z.int().min(1).max(MAX_RESULTS).default(5),
  }),
  async run(context, { query, count }) {
    const row = await accessOf(context)
    const { web } = context.deps
    const wanted = { ...searchKeyOf(web.cipher, row), query, count, domains: row.allowedDomains }
    return { results: await searchWeb(wanted, web, context.signal) }
  },
})

export const webTools: readonly ChatTool[] = [fetchUrl, webSearch]
