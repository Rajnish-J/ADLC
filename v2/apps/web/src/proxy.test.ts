import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { proxy } from './proxy.ts'

beforeEach(() => vi.stubEnv('WEB_URL', 'https://adlc.example.com'))
afterEach(() => vi.unstubAllEnvs())

const send = (method: string, headers: Record<string, string> = {}) =>
  proxy(new Request('https://adlc.example.com/api/v1/things', { method, headers }))

it.each(['GET', 'HEAD', 'OPTIONS'])('lets %s through', (method) => {
  expect(send(method, { 'sec-fetch-site': 'cross-site' })).toBeUndefined()
})

it.each([{ 'sec-fetch-site': 'same-origin' }, { origin: 'https://adlc.example.com' }] as Record<string, string>[])(
  'allows a mutation with %j',
  (headers) => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(send(method, headers)).toBeUndefined()
  },
)

it.each([
  {},
  { origin: 'null' },
  { origin: 'https://evil.example' },
  { origin: 'https://evil.example', host: 'evil.example', 'x-forwarded-host': 'evil.example' },
  { 'sec-fetch-site': 'same-site', origin: 'https://adlc.example.com' },
  { 'sec-fetch-site': 'cross-site' },
  { 'sec-fetch-site': 'none' },
] as Record<string, string>[])('refuses a mutation with %j', (headers) => {
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) expect(send(method, headers)?.status).toBe(403)
})
