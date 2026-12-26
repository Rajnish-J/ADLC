import type { RequestListener } from 'node:http'
import { afterEach, expect, it } from 'vitest'
import { listen, ME, startPlatform, TOKEN, WEB_URL } from '../testing/platform.js'
import { PlatformClient } from './client.js'

const open: { close(): Promise<void> }[] = []
afterEach(async () => {
  await Promise.all(open.splice(0).map((server) => server.close()))
})

async function platform() {
  const server = await startPlatform()
  open.push(server)
  return server
}
async function serve(handler: RequestListener) {
  const server = await listen(handler)
  open.push(server)
  return server
}

it('reads who the token belongs to and where the web app is', async () => {
  const { url, requests } = await platform()
  const client = new PlatformClient(url, TOKEN)
  // A capability this version does not know changes nothing.
  expect(await client.me()).toEqual(ME)
  expect(await client.platform()).toEqual({ webUrl: WEB_URL })
  expect(requests.map(({ path }) => path)).toEqual(['/api/v1/me', '/api/v1/platform'])
  for (const { headers } of requests) {
    expect(headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, 'x-adlc-client': 'extension' })
  }
})

it('revokes its own token, which then no longer works', async () => {
  const { url, tokens } = await platform()
  const client = new PlatformClient(url, TOKEN)
  await client.revokeToken()
  expect(tokens.size).toBe(0)
  await expect(client.me()).rejects.toMatchObject({ failure: 'refused' })
})

it('says that a platform is unreachable when nothing listens', async () => {
  const { url, close } = await listen(() => {})
  await close()
  await expect(new PlatformClient(url, TOKEN).me()).rejects.toMatchObject({ failure: 'unreachable' })
})

it('gives up on a platform that does not answer in time', async () => {
  const { url } = await serve(() => {})
  await expect(new PlatformClient(url, TOKEN, 50).me()).rejects.toMatchObject({ failure: 'unreachable' })
})

it('does not follow a redirect with the token', async () => {
  const elsewhere = await platform()
  const { url } = await serve((_request, response) => {
    response.writeHead(302, { location: `${elsewhere.url}/api/v1/me` }).end()
  })
  await expect(new PlatformClient(url, TOKEN).me()).rejects.toMatchObject({ failure: 'unreachable' })
  expect(elsewhere.requests).toEqual([])
})

it.each([
  [503, { error: 'unavailable', message: 'Back soon.' }, 'unreachable', 'Back soon.'],
  [502, 'bad gateway', 'unreachable', 'is not available right now'],
  [429, { error: 'busy', message: 'Slow down.' }, 'unreachable', 'Slow down.'],
  [403, { error: 'forbidden', message: 'Not you.' }, 'unexpected', 'Not you.'],
  [404, '<html>', 'unexpected', 'Check the platform URL'],
  [200, '<html>', 'unexpected', 'Check the platform URL'],
  [200, { user: null }, 'unexpected', 'Check the platform URL'],
])('explains an answer of %i with %j', async (status, body, failure, message) => {
  const { url } = await serve((_request, response) => {
    response.writeHead(status).end(typeof body === 'string' ? body : JSON.stringify(body))
  })
  await expect(new PlatformClient(url, TOKEN).me()).rejects.toMatchObject({
    failure,
    message: expect.stringContaining(message),
  })
})
