import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { findSecrets } from './secrets.js'

/** Made up here, so that no file of this repository holds something with the shape of a secret. */
const random = (seed: string, length: number) =>
  createHash('sha512')
    .update(seed)
    .digest('base64')
    .replace(/[^A-Za-z0-9]/g, '')
    .repeat(2)
    .slice(0, length)
const kinds = (text: string, values?: string[]) => findSecrets(text, values).map(({ kind }) => kind)
const header = (name: string) => `-----BEGIN ${name}PRIVATE KEY-----`

describe('findSecrets', () => {
  it.each([
    ['github-token', `ghp_${random('a', 36)}`],
    ['github-token', `github_pat_${random('b', 60)}`],
    ['adlc-token', `sdlc_pat_${random('c', 40)}`],
    ['gitlab-token', `glpat-${random('d', 20)}`],
    ['npm-token', `npm_${random('e', 36)}`],
    ['slack-token', `xoxb-${random('f', 40)}`],
    ['stripe-key', `sk_live_${random('g', 24)}`],
    ['ai-provider-key', `sk-ant-${random('h', 40)}`],
    ['google-api-key', `AIza${random('i', 35)}`],
    ['json-web-token', `eyJ${random('j', 20)}.eyJ${random('k', 30)}.${random('l', 43)}`],
    // In parts, because scanners of the repository take the whole address for a real one.
    ['password-in-address', ['postgres://app', `${random('m', 16)}@db.acme.io`].join(':')],
  ])('finds a %s wherever it is', (kind, value) => {
    for (const text of [value, `const a = '${value}'`, `KEY=${value}\n`, `x\n  - ${value} # note`]) {
      expect(findSecrets(text), text).toEqual([{ kind, at: text.indexOf(value), value }])
    }
  })

  it('finds a key of AWS and a private key with its whole content', () => {
    expect(kinds(`AKIA${'Q3EGRYT2WZ5KLMN7'}`)).toEqual(['aws-access-key'])
    const body = `${random('key', 64)}\n${random('more', 64)}`
    const block = `${header('RSA ')}\n${body}\n-----END RSA PRIVATE KEY-----`
    expect(findSecrets(`a\n${block}\nb`)).toEqual([{ kind: 'private-key', at: 2, value: block }])
    expect(kinds(`key = "${header('')}\\n${random('key', 64)}"`)).toEqual(['private-key'])
    expect(kinds(`if (text.startsWith('${header('')}')) return`)).toEqual([])
  })

  it.each([
    `password: "${random('p', 20)}"`,
    `"clientSecret": "${random('p', 20)}"`,
    `API_KEY = '${random('p', 32)}'`,
    `const accessToken = \`${random('p', 32)}\``,
    `{\\"api_key\\": \\"${random('p', 32)}\\"}`,
  ])('finds a random value that is given to a name for secrets: %s', (text) => {
    const [found, ...others] = findSecrets(text)
    expect([found?.kind, others]).toEqual(['assigned-secret', []])
    expect(text).toContain(found!.value)
  })

  it.each([
    `password = "correct horse battery staple"`,
    `password: 'hunter2'`,
    `token: process.env.GITHUB_TOKEN`,
    `token = "\${{ secrets.DEPLOY_TOKEN_2024 }}"`,
    `const apiKey = getKey('production-2024')`,
    `apiKey: "your-api-key-goes-here-123"`,
    `API_KEY="xxxxxxxxxxxxxxxxxxxxxxxx1"`,
    `secret: "https://vault.acme.io/v1/a1b2c3d4"`,
    `secretKey: "/run/secrets/app_key_2024x"`,
    `tokenHash: "${random('hash', 40)}"`,
    `integrity: "sha512-${random('lock', 80)}=="`,
    `ghp_${'x'.repeat(36)}`,
    `ghp_${'a'.repeat(36)}`,
    `AKIA${'IOSFODNN7EXAMPLE'}`,
    `postgres://postgres:postgres1@localhost:5432/app`,
    `postgres://app:s3cretpass@db:5432/app`,
    `postgres://user:pa55word99@db.example.com/app`,
    `https://user:\${PASSWORD}@acme.io`,
    `task-${random('t', 30)}`,
  ])('leaves out what is no secret: %s', (text) => {
    expect(findSecrets(text)).toEqual([])
  })

  it('finds the values that it is told, but not words', () => {
    const value = random('env', 24)
    expect(findSecrets(`a ${value} b ${value}`, [value, value])).toEqual([
      { kind: 'env-value', at: 2, value },
      { kind: 'env-value', at: 29, value },
    ])
    expect(findSecrets('postgres development true 5432', ['postgres', 'development', 'true', '5432'])).toEqual([])
    // It is found once, as what it is.
    const token = `ghp_${random('a', 36)}`
    expect(kinds(token, [token])).toEqual(['github-token'])
  })

  it('takes no longer than the text is long', () => {
    const started = performance.now()
    for (const part of ['a', 'password', 'ab.', 'token="', 'eyJ', 'x://a:', '-----BEGIN PRIVATE KEY-----a', 'AKIA']) {
      findSecrets(part.repeat(Math.ceil(1_000_000 / part.length)))
    }
    expect(performance.now() - started).toBeLessThan(5_000)
  })
})
