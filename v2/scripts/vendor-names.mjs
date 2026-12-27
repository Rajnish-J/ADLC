// Fails when a file names the cloud vendor that v1 depended on. v2 must not need any particular vendor, and
// docs/removed-in-v2.md is the one document that says what was removed (#48). Checks the whole repository, not only v2/.
// It needs no packages, so CI runs it without an install.
//
//   node scripts/vendor-names.mjs
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

const NAMES = /azure|foundry|msal/i
// Only as a word or as a part of a camelCase name, because "central" contains it too. That depends on the case.
const ENTRA = /(?<![A-Za-z])entra(?![a-z])|Entra(?![a-z])|(?<![A-Z])ENTRA(?![A-Z])/

/** Records of v1 and of the work on v2. They are history, or a copy of the issues on GitHub. */
export const ARCHIVES = ['docs/legacy-v1/', 'docs/wayfinder/', 'docs/dev/', 'docs/research/']

/** Give the exact path. Most of these are tests that prove that a value of v1 is refused. */
export const ALLOWED_FILES = [
  'docs/removed-in-v2.md',
  'v2/scripts/vendor-names.mjs',
  'v2/tests/vendor-names.test.ts',
  'v2/apps/api/src/db/repositories.db.test.ts',
  'v2/apps/api/src/repos/routes.db.test.ts',
  'v2/apps/api/src/repos/url.test.ts',
  'v2/packages/contracts/src/identity.test.ts',
  'v2/packages/contracts/src/repositories.test.ts',
  'v2/packages/contracts/src/runs.test.ts',
  'v2/packages/core/src/env.test.ts',
  'v2/tests/env-cases.json',
  'v2/tests/extension-auth.test.ts',
  'v2/tests/no-azure.test.ts',
]

const LOCK_FILE = /(^|\/)(package-lock\.json|[^/]+\.lock)$/
/** Random text, so any short name turns up in one sooner or later. */
const HASH = /\bsha\d+-[\w+/]+=*/g

const isNamed = (text) => NAMES.test(text) || ENTRA.test(text)

export const isAllowed = (path) => ALLOWED_FILES.includes(path) || ARCHIVES.some((folder) => path.startsWith(folder))

/** Where a file names the vendor: `path` for its own name, `path:line` for its content. */
export function findNames(path, content) {
  const text = LOCK_FILE.test(path) ? content.replace(HASH, '') : content
  const lines = text.split('\n').flatMap((line, index) => (isNamed(line) ? [`${path}:${index + 1}`] : []))
  return isNamed(path) ? [path, ...lines] : lines
}

/** The content of a file of the repository, or nothing when it is binary. */
export function readText(path) {
  const content = readFileSync(join(ROOT, path))
  return content.includes(0) ? '' : content.toString('utf8')
}

/** Every file that git tracks or would add, with paths from the root of the repository. */
export function repositoryFiles() {
  const args = ['ls-files', '-z', '--cached', '--others', '--exclude-standard']
  const output = execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  // A file that was deleted but not staged is still listed.
  return output.split('\0').filter((path) => path && existsSync(join(ROOT, path)))
}

export const checkRepository = () =>
  repositoryFiles()
    .filter((path) => !isAllowed(path))
    .flatMap((path) => findNames(path, readText(path)))

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const found = checkRepository()
  if (found.length > 0) {
    console.error(`These places name a cloud vendor that v2 must not depend on:\n  ${found.join('\n  ')}`)
    console.error('Describe it without the name, or see docs/removed-in-v2.md for the exceptions.')
    process.exit(1)
  }
}
