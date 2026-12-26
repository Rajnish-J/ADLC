// A platform on this computer that knows some tokens.
import { createServer, type IncomingHttpHeaders, type RequestListener } from 'node:http'
import type { AddressInfo } from 'node:net'
import { ACCESS_TOKEN_PREFIX } from '@adlc/contracts'

/** Made up. Built from the prefix, so that secret scanners do not take it for a real token. */
export const TOKEN = `${ACCESS_TOKEN_PREFIX}for-tests`
export const WEB_URL = 'https://adlc.example.com'
export const ME = {
  user: {
    id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f01',
    email: 'ada@example.com',
    displayName: 'Ada',
    avatarUrl: null,
    orgRole: 'member' as const,
  },
  organization: { id: '3f0f3c58-6a3c-4e0b-9d5c-0a4d1a6f6f02', name: 'Demo', slug: 'demo' },
}

export async function listen(handler: RequestListener) {
  const server = createServer(handler)
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve())
        server.closeAllConnections()
      }),
  }
}

export async function startPlatform() {
  const tokens = new Set([TOKEN])
  const requests: { method: string; path: string; headers: IncomingHttpHeaders }[] = []
  const platform = {
    tokens,
    requests,
    /** Answers 503 to everything. */
    isDown: false,
    url: '',
    close: async () => {},
  }
  const server = await listen((request, response) => {
    const { method = '', url: path = '', headers } = request
    requests.push({ method, path, headers })
    const send = (status: number, body?: object) => {
      response.writeHead(status, { 'content-type': 'application/json' })
      response.end(body && JSON.stringify(body))
    }
    const token = headers.authorization?.replace('Bearer ', '') ?? ''
    if (platform.isDown) send(503, { error: 'unavailable', message: 'The database is away.' })
    else if (!tokens.has(token)) send(401, { error: 'unauthorized', message: 'Sign in again.' })
    else if (method === 'GET' && path === '/api/v1/me') send(200, { ...ME, capabilities: ['new:one'], preferences: {} })
    else if (method === 'GET' && path === '/api/v1/platform') send(200, { webUrl: WEB_URL })
    else if (method === 'DELETE' && path === '/api/v1/tokens/current') {
      tokens.delete(token)
      send(204)
    } else send(404, { error: 'not_found', message: 'There is nothing here.' })
  })
  return Object.assign(platform, server)
}
