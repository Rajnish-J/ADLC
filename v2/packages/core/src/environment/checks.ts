// The commands that show that a change works: tests, linter, build, types and format. They come from the description of
// the environment, and otherwise from what the files of the project say.
import {
  CHECK_KINDS,
  LOCK_FILES,
  PACKAGE_MANAGERS,
  type CheckKind,
  type DescribedCommand,
  type PackageManager,
} from './model.js'
import type { ProjectFile } from './propose.js'

/** The names of the files that a proposal of checks reads. Of a lock file and a pytest.ini only the place matters. */
export const CHECK_FILES: readonly string[] = [
  'package.json',
  'pyproject.toml',
  'pytest.ini',
  ...Object.values(LOCK_FILES),
]

/** The names that projects give these scripts, the usual one first. */
const SCRIPTS: Record<CheckKind, readonly string[]> = {
  test: ['test', 'tests', 'test:unit'],
  lint: ['lint', 'eslint'],
  build: ['build'],
  typecheck: ['typecheck', 'type-check', 'types', 'check-types', 'tsc'],
  format: ['format', 'fmt', 'prettier'],
}
/** What npm writes into a new package. */
const NO_TEST = /no test specified/

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const depthOf = (folder: string) => (folder === '' ? 0 : folder.split('/').length)
const isIn = (folder: string, above: string) => above === '' || folder === above || folder.startsWith(`${above}/`)

/** The commands by kind, the one that is closest to the top of the project first. */
export function proposeChecks(files: readonly ProjectFile[]): Record<CheckKind, DescribedCommand[]> {
  const sorted = [...files].sort((a, b) => depthOf(a.path) - depthOf(b.path) || (a.path < b.path ? -1 : 1))
  const found = Object.fromEntries(CHECK_KINDS.map((kind) => [kind, [] as DescribedCommand[]])) as Record<
    CheckKind,
    DescribedCommand[]
  >
  /** A lock file counts for the folders below it, as in a workspace. The closest one wins. */
  const managerOf = (folder: string, wanted: readonly PackageManager[]) =>
    wanted
      .flatMap((manager) =>
        sorted
          .filter(({ path }) => nameOf(path) === LOCK_FILES[manager] && isIn(folder, folderOf(path)))
          .map(({ path }) => ({ manager, depth: depthOf(folderOf(path)) })),
      )
      .sort((a, b) => b.depth - a.depth)[0]?.manager

  for (const { path, content } of sorted) {
    const folder = folderOf(path)
    if (nameOf(path) === 'package.json') {
      const scripts = scriptsOf(content)
      const manager = managerOf(
        folder,
        PACKAGE_MANAGERS.filter((one) => one !== 'uv'),
      )
      for (const kind of CHECK_KINDS) {
        const name = SCRIPTS[kind].find((one) => scripts[one] !== undefined && !NO_TEST.test(scripts[one]))
        if (name) found[kind].push({ command: `${manager ?? 'npm'} run ${name}`, folder })
      }
    }
    if (nameOf(path) === 'pyproject.toml') {
      const run = managerOf(folder, ['uv']) ? 'uv run ' : ''
      const names = (tool: string) => new RegExp(`^\\s*\\[tool\\.${tool}[\\].]|^\\s*["']?${tool}\\b`, 'm').test(content)
      const hasIni = sorted.some((one) => nameOf(one.path) === 'pytest.ini' && folderOf(one.path) === folder)
      if (names('pytest') || hasIni) found.test.push({ command: `${run}pytest`, folder })
      if (names('ruff')) {
        found.lint.push({ command: `${run}ruff check .`, folder })
        found.format.push({ command: `${run}ruff format .`, folder })
      }
      if (names('mypy')) found.typecheck.push({ command: `${run}mypy .`, folder })
    }
  }
  return found
}

function scriptsOf(content: string): Record<string, string> {
  try {
    const json: unknown = JSON.parse(content.replace(/^\uFEFF/, ''))
    const scripts = (json as { scripts?: unknown } | null)?.scripts
    if (typeof scripts !== 'object' || scripts === null) return {}
    return Object.fromEntries(Object.entries(scripts).filter((entry) => typeof entry[1] === 'string')) as Record<
      string,
      string
    >
  } catch {
    return {}
  }
}
