// Reads a web page that a person or a model named (ADR 0017). Every address, also each one of a redirect, has to be on the
// public internet and on the list of allowed domains when there is one. Only text is read, and only so much of it.
import { AddressRefused, hostOf } from '../net/addresses.js'
import { guardedFetch, type GuardOptions } from '../net/guardedFetch.js'
import { toMarkdown } from './markdown.js'

const TIMEOUT_MS = 15_000
const MAX_BYTES = 2_000_000
const MAX_REDIRECTS = 3

/** Says why a page or a search did not work. Its message is safe for the model and the person. */
export class WebProblem extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WebProblem'
  }
}

/** What the tests replace, because they have no internet. */
export interface WebOptions {
  guard?: Pick<GuardOptions, 'allowPrivate' | 'resolve'>
  timeoutMs?: number
  /** Where the search services are. */
  searchUrls?: { brave: string; tavily: string }
}

/** Whether a host is one of the domains or below one. An empty list allows all. */
export const isAllowed = (url: URL, domains: readonly string[]): boolean => {
  const host = hostOf(url)
  return domains.length === 0 || domains.some((domain) => host === domain || host.endsWith(`.${domain}`))
}

export interface ReadPage {
  /** Where it ended after the redirects. */
  url: string
  title: string
  text: string
  /** Whether the page is longer than what was read. */
  isCut: boolean
}

const READABLE = /^(text\/|application\/(.+\+)?(json|xml|yaml|x-yaml)$|application\/(javascript|xhtml\+xml)$)/

/** What a request to the web may take, and the reason when it does not work. */
export async function withLimits<T>(
  signal: AbortSignal | undefined,
  { timeoutMs = TIMEOUT_MS }: WebOptions,
  what: string,
  work: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const late = AbortSignal.timeout(timeoutMs)
  try {
    return await work(signal ? AbortSignal.any([signal, late]) : late)
  } catch (error) {
    signal?.throwIfAborted()
    if (error instanceof WebProblem) throw error
    if (error instanceof AddressRefused) throw new WebProblem(error.message)
    if (late.aborted) throw new WebProblem(`${what} did not answer in time.`)
    const { code } = error as NodeJS.ErrnoException
    if (code === 'ENOTFOUND') throw new WebProblem('There is no server with this name.')
    throw new WebProblem(`${what} cannot be reached.`)
  }
}

/** The body, up to a number of bytes. */
export async function bodyOf(response: Response, max = MAX_BYTES): Promise<{ bytes: Buffer; isCut: boolean }> {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body ?? []) {
    chunks.push(chunk)
    size += chunk.length
    // Leaving the loop closes the connection.
    if (size > max) break
  }
  return { bytes: Buffer.concat(chunks).subarray(0, max), isCut: size > max }
}

/** The text in the encoding that the server or the page names. */
function decode(bytes: Buffer, contentType: string, isHtml: boolean): string {
  const named =
    /charset\s*=\s*["']?([\w-]+)/i.exec(contentType)?.[1] ??
    (isHtml ? /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(bytes.toString('latin1', 0, 2048))?.[1] : undefined)
  try {
    return new TextDecoder(named ?? 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

export async function readPage(
  address: string,
  domains: readonly string[],
  options: WebOptions = {},
  signal?: AbortSignal,
): Promise<ReadPage> {
  if (!URL.canParse(address)) throw new WebProblem('This is not an address. It has to start with https:// or http://.')
  const check = (url: URL) => {
    if (!isAllowed(url, domains)) {
      throw new WebProblem(`${hostOf(url)} is not on the list of domains that an organization admin allowed.`)
    }
  }
  return withLimits(signal, options, 'The page', async (stop) => {
    const headers = {
      accept: 'text/markdown, text/html, text/plain;q=0.9, application/json;q=0.8, */*;q=0.1',
      'user-agent': 'ADLC',
    }
    const limits = { ...options.guard, maxRedirects: MAX_REDIRECTS, check }
    const response = await guardedFetch(address, { headers, signal: stop }, limits)
    const type = response.headers.get('content-type')?.toLowerCase() ?? ''
    const refuse = async (message: string) => {
      await response.body?.cancel()
      return new WebProblem(message)
    }
    if (!response.ok) throw await refuse(`The page answered with the status ${response.status}.`)
    const kind = type.split(';')[0]!.trim()
    if (!READABLE.test(kind)) throw await refuse(`Only text can be read, and this is ${kind || 'something unknown'}.`)
    const { bytes, isCut } = await bodyOf(response)
    const isHtml = kind === 'text/html' || kind === 'application/xhtml+xml'
    const source = decode(bytes, type, isHtml)
    const page = isHtml ? toMarkdown(source, response.url) : { title: '', text: source, isCut: false }
    return { ...page, url: response.url, isCut: isCut || page.isCut }
  })
}
