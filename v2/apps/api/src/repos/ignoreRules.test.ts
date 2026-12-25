import { describe, expect, it } from 'vitest'
import { gitignoreDir, IgnoreRules, looksSecret } from './ignoreRules.js'

const rules = new IgnoreRules(
  new Map([
    ['app', '!keep.log\nlocal/\n'],
    ['', '*.log\nbuild/\n/root-only.txt\n'],
  ]),
)

describe('IgnoreRules', () => {
  it.each([
    ['debug.log', 'ignored'],
    ['app/debug.log', 'ignored'],
    // A deeper file wins, only below its folder.
    ['app/keep.log', 'keep'],
    ['keep.log', 'ignored'],
    ['app/local/a.ts', 'ignored'],
    ['local/a.ts', 'keep'],
    ['root-only.txt', 'ignored'],
    ['app/root-only.txt', 'keep'],
    // Nothing below an ignored folder comes back.
    ['build/keep.log', 'ignored'],
    ['app/build/x.ts', 'ignored'],
    ['node_modules/x/index.js', 'ignored'],
    ['app/node_modules/x.js', 'ignored'],
    ['.git/config', 'ignored'],
    ['.env', 'secret'],
    ['app/.env.production', 'secret'],
    ['.env.example', 'keep'],
    ['certs/server.pem', 'secret'],
    ['src/index.ts', 'keep'],
    ['.gitignore', 'keep'],
  ])('%s is %s', (path, expected) => {
    expect(rules.classify(path)).toBe(expected)
  })

  it('knows which folder a .gitignore governs', () => {
    expect(gitignoreDir('.gitignore')).toBe('')
    expect(gitignoreDir('a/b/.gitignore')).toBe('a/b')
    expect(gitignoreDir('a/.gitignored')).toBeNull()
  })

  it.each(['id_rsa', 'secrets.yaml', '.npmrc', 'credentials.json', 'k/store.p12'])('%s looks secret', (path) => {
    expect(looksSecret(path)).toBe(true)
  })
})
