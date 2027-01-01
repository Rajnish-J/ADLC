// `fetch` for addresses that a person or a model chose. It connects only to the public internet: it resolves the name
// itself, checks the result, and connects to exactly that address, so that a name cannot change in between. Every
// redirect is a new request with the same checks.
import { lookup as dnsLookup, type LookupAddress } from 'node:dns'
import { request as httpRequest, type IncomingMessage } from 'node:http'
import { request as httpsRequest } from 'node:https'
import type { LookupFunction } from 'node:net'
import { Readable } from 'node:stream'
import { AddressRefused, checkAddress, checkResolved } from './addresses.js'

/** Resolves a name to all of its addresses. */
export type Resolve = (hostname: string) => Promise<LookupAddress[]>

export interface GuardOptions {
  /** For an operator who runs a server of their own. Never for an address that a model can choose. */
  allowPrivate?: boolean
  /** How many redirects are followed. None by default: a redirect would take a key somewhere else. */
  maxRedirects?: number
  /** A check of every address, the ones of redirects included. It throws `AddressRefused`. */
  check?: (url: URL) => void
  /** For tests. */
  resolve?: Resolve
}

const resolveAll: Resolve = (hostname) =>
  new Promise((resolve, reject) =>
    dnsLookup(hostname, { all: true }, (error, addresses) => (error ? reject(error) : resolve(addresses))),
  )

/** The lookup for one connection. Node connects to what it gives, and to nothing else. */
const guardedLookup =
  (resolve: Resolve, allowPrivate: boolean): LookupFunction =>
  (hostname, options, callback) => {
    resolve(hostname).then(
      (addresses) => {
        try {
          if (!allowPrivate) checkResolved(addresses)
        } catch (error) {
          return callback(error as NodeJS.ErrnoException, '', 0)
        }
        if (options.all) return (callback as (e: null, a: LookupAddress[]) => void)(null, addresses)
        callback(null, addresses[0]!.address, addresses[0]!.family)
      },
      (error: NodeJS.ErrnoException) => callback(error, '', 0),
    )
  }

const REDIRECTS = new Set([301, 302, 303, 307, 308])
/** A `Response` refuses a body for these. */
const WITHOUT_BODY = new Set([204, 205, 304])
/** They would tell the next server who is asking. */
const PRIVATE_HEADERS = new Set(['authorization', 'cookie', 'x-api-key'])

function connect(url: URL, init: RequestInit, headers: Headers, lookup: LookupFunction): Promise<IncomingMessage> {
  const { method = 'GET', body, signal } = init
  if (body != null && typeof body !== 'string') throw new TypeError('guardedFetch sends only text.')
  return new Promise((resolve, reject) => {
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest
    // A connection of its own: one from a pool could have been opened without the check.
    const options = {
      method,
      headers: Object.fromEntries(headers),
      lookup,
      agent: false as const,
      signal: signal ?? undefined,
    }
    const request = send(url, options, resolve)
    request.on('error', reject)
    request.end(body ?? undefined)
  })
}

/** Like `fetch`, but only to public addresses. Throws `AddressRefused` for another one. The body can only be text. */
export async function guardedFetch(
  input: string | URL,
  init: RequestInit = {},
  { allowPrivate = false, maxRedirects = 0, check, resolve = resolveAll }: GuardOptions = {},
): Promise<Response> {
  const lookup = guardedLookup(resolve, allowPrivate)
  let headers = new Headers(init.headers)
  // Without this, a page could arrive packed, and a small one could unpack to a huge one.
  headers.set('accept-encoding', 'identity')
  let url = new URL(input)
  let request = init
  for (let redirects = 0; ; redirects++) {
    checkAddress(url, { allowPrivate })
    check?.(url)
    init.signal?.throwIfAborted()
    const incoming = await connect(url, request, headers, lookup)
    const status = incoming.statusCode!
    const { location } = incoming.headers
    if (REDIRECTS.has(status) && location) {
      incoming.destroy()
      if (redirects >= maxRedirects) {
        throw new AddressRefused(maxRedirects === 0 ? 'The server sent us to another address.' : 'Too many redirects.')
      }
      if (!URL.canParse(location, url.href))
        throw new AddressRefused('The server sent us to an address that is not valid.')
      const next = new URL(location, url)
      if (next.origin !== url.origin) headers = new Headers([...headers].filter(([name]) => !PRIVATE_HEADERS.has(name)))
      if (status === 303 || (status < 303 && request.method === 'POST'))
        request = { ...request, method: 'GET', body: null }
      url = next
      continue
    }
    const received = new Headers()
    for (const [name, value] of Object.entries(incoming.headersDistinct)) {
      value?.forEach((entry) => received.append(name, entry))
    }
    const stream = WITHOUT_BODY.has(status) ? null : (Readable.toWeb(incoming) as ReadableStream<Uint8Array>)
    if (!stream) incoming.resume()
    const response = new Response(stream, { status, statusText: incoming.statusMessage ?? '', headers: received })
    // Where it ended after the redirects, as with `fetch`.
    Object.defineProperty(response, 'url', { value: url.href })
    return response
  }
}
