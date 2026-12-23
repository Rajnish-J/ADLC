// Prints a new Ed25519 key pair for the calls from the web app to the API, as lines for v2/.env.
// To replace a key in production, follow "Rotating the signing key" in docs/adr/0006.
//
//   node scripts/auth-keys.mjs
import { generateKeyPairSync, randomBytes } from 'node:crypto'

const { privateKey } = generateKeyPairSync('ed25519')
const { kty, crv, x, d } = privateKey.export({ format: 'jwk' })
const publicKey = { kty, crv, kid: randomBytes(8).toString('hex'), x }

console.log('# Web app only. Keep it secret.')
console.log(`AUTH_SIGNING_KEY='${JSON.stringify({ ...publicKey, d })}'`)
console.log('# API only.')
console.log(`AUTH_JWKS='${JSON.stringify({ keys: [publicKey] })}'`)
