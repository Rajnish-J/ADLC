import { expect, it } from 'vitest'
import { scanRisky } from './risky.js'

const look = (path: string, text: string, removed = '') =>
  scanRisky({ added: [{ path, parts: [{ line: 5, text }], removed: removed ? [{ line: 5, text: removed }] : [] }] })
const kinds = (path: string, text: string, removed?: string) =>
  look(path, text, removed).findings.map(({ kind }) => kind)

it.each([
  ['a.ts', `new Agent({ rejectUnauthorized: false })`],
  ['a.ts', `process.env['NODE_TLS_REJECT_UNAUTHORIZED'] = '0'`],
  ['.env.example', `NODE_TLS_REJECT_UNAUTHORIZED=0`],
  ['a.py', `requests.get(url, verify=False)`],
  ['a.py', `ssl._create_unverified_context()`],
  ['a.go', `&tls.Config{InsecureSkipVerify: true}`],
  ['a.sh', `curl -sSk https://acme.io`],
  ['a.sh', `curl -o x --insecure https://acme.io`],
  ['.npmrc', `strict-ssl=false`],
])('finds a switched-off TLS check in %s: %s', (path, line) => {
  expect(kinds(path, line)).toEqual(['tls-check-switched-off'])
})

it.each([
  ['a.ts', 'execSync(`git log ${branch}`)'],
  ['a.ts', `child_process.exec('rm ' + path)`],
  ['a.ts', `spawn(name, args, { shell: true })`],
  ['a.py', `os.system(f"rm {path}")`],
  ['a.py', `os.system("rm " + path)`],
  ['a.py', `subprocess.run(command, shell=True)`],
  ['.github/workflows/ci.yml', `run: echo "\${{ github.event.issue.title }}"`],
])('finds a shell with text from outside in %s: %s', (path, line) => {
  expect(kinds(path, line)).toEqual(['shell-with-outside-text'])
})

it.each([
  ['a.test.ts', `it.skip('works', () => {})`],
  ['a.test.ts', `  test.describe.only('x', () => {})`],
  ['a.test.ts', `xit('works')`],
  ['test_a.py', `@pytest.mark.skip(reason="later")`],
  ['test_a.py', `    self.skipTest("later")`],
  ['a_test.go', `t.Skip("later")`],
  ['ATest.java', `  @Disabled("later")`],
  ['a.rs', `#[ignore]`],
])('finds a skipped test in %s: %s', (path, line) => {
  expect(kinds(path, line)).toEqual(['skipped-test'])
})

it.each([
  ['a.ts', `/* eslint-disable no-console */`],
  ['a.ts', `// @ts-nocheck`],
  ['ci.yml', `    continue-on-error: true`],
  ['a.sh', `git commit --no-verify -m x`],
  ['a.py', `x = eval(y)  # nosec`],
])('finds another check that was switched off in %s: %s', (path, line) => {
  expect(kinds(path, line)).toEqual(['check-switched-off'])
})

it.each([
  ['a.ts', `new Agent({ rejectUnauthorized: true })`],
  ['a.ts', `// never set rejectUnauthorized: false`],
  ['a.py', `requests.get(url, verify=True)`],
  ['a.sh', `curl -fsSL https://acme.io/k`],
  ['README.md', `curl -k https://localhost`],
  ['a.ts', 'pattern.exec(`${text}`)'],
  ['a.ts', `execFile('git', ['log', branch])`],
  ['a.ts', `execSync('npm ci')`],
  ['a.py', `os.system("ls")`],
  ['.github/workflows/ci.yml', `ref: \${{ github.event.pull_request.head.sha }}`],
  ['a.test.ts', `it('skips what is old', () => {})`],
  ['a.ts', `list.skip(3)`],
  ['a.ts', `profit(3)`],
  ['a.ts', `// eslint-disable-next-line no-console -- it is a script`],
  ['a.min.js', `it.skip(${'x'.repeat(1_000)})`],
])('leaves out in %s: %s', (path, line) => {
  expect(kinds(path, line)).toEqual([])
})

it('says where, and nothing of the code', () => {
  expect(look('a.test.ts', `const secretName = 1\nit.skip('works')\nit.skip('too')`)).toEqual({
    scan: 'risky_changes',
    problem: null,
    count: 2,
    findings: [6, 7].map((line) => ({
      path: 'a.test.ts',
      line,
      kind: 'skipped-test',
      text: null,
      fingerprint: 'skipped-test',
    })),
  })
})

it('finds a permission check that is gone, not one that moved', () => {
  const removed = `  assertCan(actor, 'run.start')`
  expect(look('a.ts', 'const x = 1', removed).findings).toMatchObject([{ line: 5, kind: 'permission-check-removed' }])
  for (const line of [
    '@login_required',
    '  requireAdmin(user)',
    'if not has_permission(user):',
    '  if (!isAuthorized(user)) return',
  ]) {
    expect(kinds('a.py', '', line), line).toEqual(['permission-check-removed'])
  }
  expect(kinds('a.ts', `  assertCan(access.actor, 'run.start')`, removed)).toEqual([])
  const file = (path: string, added: string, gone: string) => ({
    path,
    parts: [{ line: 1, text: added }],
    removed: gone ? [{ line: 1, text: gone }] : [],
  })
  expect(scanRisky({ added: [file('a.ts', '', removed), file('b.ts', removed, '')] }).count).toBe(0)
  // One of two is gone.
  expect(kinds('a.ts', removed, `${removed}\n${removed}`)).toHaveLength(1)
  for (const line of [`import { assertCan } from './rbac.js'`, `// assertCan(actor) is not needed`, `canvas(3)`]) {
    expect(kinds('a.ts', '', line), line).toEqual([])
  }
  expect(kinds('a.test.ts', '', removed)).toEqual([])
})

it('says that it could not look when there is too much text', () => {
  expect(scanRisky({ added: null })).toMatchObject({ count: 0, problem: expect.stringContaining('Too much') })
})

it('takes no longer than the text is long', () => {
  const started = performance.now()
  for (const part of ['curl a ', 'it.a', "exec('a", 'os.system(a', 'require', 'git a ', '#', 'is_']) {
    const line = part.repeat(Math.floor(1_000 / part.length))
    const text = Array.from({ length: 1_000 }, () => line).join('\n')
    look('a.ts', text, text)
  }
  expect(performance.now() - started).toBeLessThan(8_000)
})
