import { generateKeyPairSync } from 'node:crypto'
import type { PublicSigningKey } from '@adlc/core/env'
import { importJWK, SignJWT, UnsecuredJWT } from 'jose'
import { expect, it } from 'vitest'
import { buildApp } from '../app.js'
import type { Db } from '../db/client.js'
import { internalTokenVerifier } from './internalToken.js'

const ISSUER = 'https://adlc.example.com'

function newKey(kid: string) {
  const { x, d } = generateKeyPairSync('ed25519').privateKey.export({ format: 'jwk' })
  const publicKey: PublicSigningKey = { kty: 'OKP', crv: 'Ed25519', kid, x: x! }
  return { publicKey, privateKey: { ...publicKey, d: d! } }
}
const current = newKey('one')
const next = newKey('two')
const stranger = newKey('one')
const verify = internalTokenVerifier([current.publicKey, next.publicKey], ISSUER)

interface Changes {
  key?: ReturnType<typeof newKey>
  header?: Record<string, unknown>
  claims?: Record<string, unknown>
}

async function sign({ key = current, header, claims }: Changes = {}): Promise<string> {
  const now = Math.floor(Date.now() / 1000)
  return new SignJWT({ iss: ISSUER, aud: 'adlc-api-auth', iat: now, exp: now + 60, ...claims })
    .setProtectedHeader({ alg: 'EdDSA', typ: 'adlc+jwt', kid: key.publicKey.kid, ...header })
    .sign(await importJWK(key.privateKey, 'EdDSA'))
}
const now = () => Math.floor(Date.now() / 1000)

it('accepts a token of every configured key', async () => {
  expect(await verify(`Bearer ${await sign()}`)).toBe(true)
  expect(await verify(`Bearer ${await sign({ key: next })}`)).toBe(true)
})

it.each<[string, () => Changes]>([
  ['a key that is not configured', () => ({ key: stranger })],
  ['no kid', () => ({ header: { kid: undefined } })],
  ['another typ', () => ({ header: { typ: 'JWT' } })],
  ['another issuer', () => ({ claims: { iss: 'https://evil.example' } })],
  ['the audience of normal routes', () => ({ claims: { aud: 'adlc-api' } })],
  ['two audiences', () => ({ claims: { aud: ['adlc-api', 'adlc-api-auth'] } })],
  ['a lifetime over 60 s', () => ({ claims: { exp: now() + 61 } })],
  ['an end in the past', () => ({ claims: { iat: now() - 95, exp: now() - 35 } })],
  ['a start in the future', () => ({ claims: { iat: now() + 40, exp: now() + 100 } })],
  ['no end', () => ({ claims: { exp: undefined } })],
  ['no start', () => ({ claims: { iat: undefined } })],
])('refuses a token with %s', async (_name, changes) => {
  expect(await verify(`Bearer ${await sign(changes())}`)).toBe(false)
})

it('refuses a missing, tampered, unsigned or shared-secret token', async () => {
  const [header, payload, signature] = (await sign()).split('.')
  const claims = { iss: ISSUER, aud: 'adlc-api-auth', iat: now(), exp: now() + 60 }
  const forged = Buffer.from(JSON.stringify({ ...claims, extra: true })).toString('base64url')
  const hmac = await new SignJWT(claims)
    .setProtectedHeader({ alg: 'HS256', typ: 'adlc+jwt', kid: 'one' })
    .sign(new TextEncoder().encode(current.publicKey.x))
  expect(await verify(undefined)).toBe(false)
  expect(await verify(`Basic ${header}.${payload}.${signature}`)).toBe(false)
  expect(await verify(`Bearer ${header}.${forged}.${signature}`)).toBe(false)
  expect(await verify(`Bearer ${new UnsecuredJWT(claims).encode()}`)).toBe(false)
  expect(await verify(`Bearer ${hmac}`)).toBe(false)
})

it('guards the sign-in route, and leaves the health check open', async () => {
  // The database is never reached: both requests stop before it.
  const app = buildApp({ db: {} as Db, publicKeys: [current.publicKey], issuer: ISSUER })
  const post = (headers: Record<string, string>) =>
    app.inject({ method: 'POST', url: '/internal/auth/sign-in', headers, payload: { provider: 'google' } })
  const refused = await post({})
  expect([refused.statusCode, refused.json().error]).toEqual([401, 'unauthorized'])
  const invalid = await post({ authorization: `Bearer ${await sign()}` })
  expect([invalid.statusCode, invalid.json().error]).toEqual([400, 'invalid_request'])
  expect((await app.inject('/health')).statusCode).toBe(200)
})

it('has no sign-in route without keys', async () => {
  const response = await buildApp().inject({ method: 'POST', url: '/internal/auth/sign-in', payload: {} })
  expect(response.statusCode).toBe(404)
})
