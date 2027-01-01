import { once } from 'node:events'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { AddressRefused, checkAddress, isPublicAddress } from './addresses.js'
import { guardedFetch } from './guardedFetch.js'

it.each([
  '0.0.0.0',
  '10.1.2.3',
  '100.64.0.1',
  '127.0.0.1',
  '169.254.169.254',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.1',
  '198.18.0.1',
  '224.0.0.1',
  '255.255.255.255',
  '::',
  '::1',
  '::ffff:127.0.0.1',
  '::ffff:8.8.8.8',
  '64:ff9b::7f00:1',
  '2002:7f00:1::',
  '2001:db8::1',
  'fc00::1',
  'fd12:3456::1',
  'fe80::1',
  'ff02::1',
  'example.com',
  '',
])('%s is not a public address', (address) => {
  expect(isPublicAddress(address)).toBe(false)
})

it.each(['1.1.1.1', '8.8.8.8', '172.15.0.1', '172.32.0.1', '2606:4700:4700::1111'])('%s is public', (address) => {
  expect(isPublicAddress(address)).toBe(true)
})

describe('checkAddress', () => {
  it.each([
    'http://127.0.0.1/',
    // Other ways to write 127.0.0.1.
    'http://2130706433/',
    'http://0x7f.1/',
    'http://0177.0.0.1/',
    'http://[::1]/',
    'http://[::ffff:10.0.0.1]/',
    'http://localhost:3000/',
    'http://LOCALHOST./',
    'http://api.localhost/',
    'http://printer.local/',
    'http://metadata.google.internal/',
    'http://postgres:5432/',
    'https://user:password@example.com/',
    'file:///etc/passwd',
    'ftp://example.com/',
  ])('refuses %s', (url) => {
    expect(() => checkAddress(new URL(url))).toThrow(AddressRefused)
  })

  it('accepts names and public addresses, and private ones only when allowed', () => {
    expect(() => checkAddress(new URL('https://api.example.com/v1'))).not.toThrow()
    expect(() => checkAddress(new URL('https://8.8.8.8/'))).not.toThrow()
    expect(() => checkAddress(new URL('http://localhost:11434/v1'), { allowPrivate: true })).not.toThrow()
    expect(() => checkAddress(new URL('file:///etc/passwd'), { allowPrivate: true })).toThrow(AddressRefused)
  })
})

describe('guardedFetch', () => {
  let server: Server
  let port: number
  let handler: (request: IncomingMessage, response: ServerResponse) => void
  const seen: IncomingMessage[] = []

  beforeAll(async () => {
    server = createServer((request, response) => {
      seen.push(request)
      handler(request, response)
    })
    server.listen(0, '127.0.0.1')
    await once(server, 'listening')
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => {
    server.closeAllConnections()
    server.close()
  })
  beforeEach(() => {
    seen.length = 0
    handler = (_request, response) => response.end('hello')
  })

  const here = async () => [{ address: '127.0.0.1', family: 4 }]
  const allowPrivate = { allowPrivate: true, resolve: here }

  it('refuses a name that resolves to a private address, before it connects', async () => {
    const url = `http://rebind.example.com:${port}/`
    await expect(guardedFetch(url, {}, { resolve: here })).rejects.toThrow(AddressRefused)
    const mixed = async () => [{ address: '8.8.8.8', family: 4 }, ...(await here())]
    await expect(guardedFetch(url, {}, { resolve: mixed })).rejects.toThrow(AddressRefused)
    await expect(guardedFetch(`http://127.0.0.1:${port}/`)).rejects.toThrow(AddressRefused)
    expect(seen).toHaveLength(0)
  })

  it('connects to the address that it checked, and asks for the name only once', async () => {
    const resolve = vi.fn(here)
    const response = await guardedFetch(`http://api.example.com:${port}/x`, {}, { allowPrivate: true, resolve })
    expect([response.status, await response.text()]).toEqual([200, 'hello'])
    expect(resolve).toHaveBeenCalledTimes(1)
    expect(seen[0]!.headers.host).toBe(`api.example.com:${port}`)
  })

  it('sends the method, the headers and the body, and gives back status and headers', async () => {
    let body = ''
    handler = async (request, response) => {
      for await (const chunk of request) body += chunk
      response.writeHead(429, { 'retry-after': '5' }).end('{}')
    }
    const init = { method: 'POST', headers: { authorization: 'Bearer k' }, body: 'ä' }
    const response = await guardedFetch(`http://api.example.com:${port}/`, init, allowPrivate)
    expect([response.ok, response.status, response.headers.get('retry-after')]).toEqual([false, 429, '5'])
    expect([body, seen[0]!.method, seen[0]!.headers.authorization]).toEqual(['ä', 'POST', 'Bearer k'])
  })

  it('refuses a redirect, unless some are allowed', async () => {
    handler = (_request, response) => response.writeHead(302, { location: '/next' }).end()
    const url = `http://api.example.com:${port}/`
    await expect(guardedFetch(url, {}, allowPrivate)).rejects.toThrow('sent us to another address')
    seen.length = 0
    await expect(guardedFetch(url, {}, { ...allowPrivate, maxRedirects: 2 })).rejects.toThrow('Too many redirects')
    expect(seen).toHaveLength(3)
  })

  it('checks the address of every redirect', async () => {
    handler = (_request, response) => response.writeHead(302, { location: 'http://blocked.example.com/' }).end()
    const check = (url: URL) => {
      if (url.hostname === 'blocked.example.com') throw new AddressRefused('Not this one.')
    }
    const options = { ...allowPrivate, maxRedirects: 3, check }
    await expect(guardedFetch(`http://api.example.com:${port}/`, {}, options)).rejects.toThrow('Not this one.')
    expect(seen).toHaveLength(1)
  })

  it('does not take a key along to another host', async () => {
    handler = (request, response) => {
      if (request.url === '/') response.writeHead(307, { location: `http://other.example.com:${port}/next` }).end()
      else response.end('there')
    }
    const init = { headers: { authorization: 'Bearer k', 'x-api-key': 'k', accept: 'text/plain' } }
    const options = { ...allowPrivate, maxRedirects: 1 }
    const response = await guardedFetch(`http://api.example.com:${port}/`, init, options)
    expect([await response.text(), response.url]).toEqual(['there', `http://other.example.com:${port}/next`])
    expect(seen[1]!.headers).toMatchObject({ accept: 'text/plain' })
    expect(seen[1]!.headers).not.toHaveProperty('authorization')
    expect(seen[1]!.headers).not.toHaveProperty('x-api-key')
  })

  it('stops when the caller does, also in the middle of the body', async () => {
    handler = (_request, response) => void response.write('part')
    const controller = new AbortController()
    const init = { signal: controller.signal }
    const response = await guardedFetch(`http://api.example.com:${port}/`, init, allowPrivate)
    const text = response.text()
    controller.abort()
    await expect(text).rejects.toThrow()
    await expect(guardedFetch(`http://api.example.com:${port}/`, init, allowPrivate)).rejects.toThrow()
  })

  it('gives an answer without a body', async () => {
    handler = (_request, response) => response.writeHead(204).end()
    const response = await guardedFetch(`http://api.example.com:${port}/`, { method: 'DELETE' }, allowPrivate)
    expect([response.status, response.body]).toEqual([204, null])
  })
})
