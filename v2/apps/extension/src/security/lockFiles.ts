// Reads which packages a project uses from the lock files of its package managers. Without a parser for YAML or TOML:
// these files are written by programs and look the same everywhere.
import { posix } from 'node:path'

export interface Package {
  name: string
  /** Empty when the file does not say which one. */
  version: string
  /** Whether the project itself asks for it. Null when the file does not tell. */
  isDirect: boolean | null
}

export interface LockFormat {
  /** The registry that its names belong to. */
  registry: string
  read(text: string): Package[]
  /** What tells its known holes. */
  audit?: 'npm' | 'pnpm'
}

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null
const objectIn = (value: unknown): Json => (isObject(value) ? value : {})
const textIn = (value: unknown) => (typeof value === 'string' ? value : '')
const IN_MODULES = 'node_modules/'

const ASKED = ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']
/** What a package.json asks for. */
export function askedFor(manifest: unknown): Package[] {
  return ASKED.flatMap((group) => Object.entries(objectIn(objectIn(manifest)[group]))).map(([name, version]) => ({
    name,
    version: textIn(version),
    isDirect: true,
  }))
}

function npmLock(text: string): Package[] {
  const lock = JSON.parse(text) as Json
  if (!isObject(lock.packages)) return npmTree(objectIn(lock.dependencies))
  const entries = Object.entries(lock.packages).map(([place, value]) => ({ place, value: objectIn(value) }))
  const own = entries.filter(({ place }) => !place.includes(IN_MODULES))
  const asked = new Set(own.flatMap(({ value }) => askedFor(value).map(({ name }) => name)))
  return entries
    .filter(({ place, value }) => place.includes(IN_MODULES) && value.link !== true)
    .map(({ place, value }) => {
      const alias = place.slice(place.lastIndexOf(IN_MODULES) + IN_MODULES.length)
      return { name: textIn(value.name) || alias, version: textIn(value.version), isDirect: asked.has(alias) }
    })
}

/** Older ones have the packages in each other. */
const npmTree = (packages: Json): Package[] =>
  Object.entries(packages).flatMap(([name, value]) => [
    { name, version: textIn(objectIn(value).version), isDirect: null },
    ...npmTree(objectIn(objectIn(value).dependencies)),
  ])

function yarnLock(text: string): Package[] {
  const found: Package[] = []
  let name: string | null = null
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) name = line.includes('@workspace:') ? null : (/^"?(@?[^@"]+)@/.exec(line)?.[1] ?? null)
    const version = /^ {2}version:? "?([^"\s]+)"?/.exec(line)?.[1]
    if (name && version) found.push({ name, version, isDirect: null })
  }
  return found
}

function pnpmLock(text: string): Package[] {
  const found: Package[] = []
  let isInPackages = false
  for (const line of text.split('\n')) {
    if (/^\S/.test(line)) isInPackages = line.startsWith('packages:')
    if (!isInPackages) continue
    const [, name, version] = /^ {2}['"]?\/?((?:@[^/@]+\/)?[^/@('"\s]+)[@/]([^('"_:\s]+)/.exec(line) ?? []
    if (name && version) found.push({ name, version, isDirect: null })
  }
  return found
}

/** @param isOwn Whether an entry is a part of the project itself. */
const tomlLock = (isOwn: (entry: string) => boolean) => (text: string) =>
  text
    .split(/^\[\[package\]\]\r?$/m)
    .slice(1)
    .filter((entry) => !isOwn(entry))
    .flatMap((entry) => {
      const name = /^name = "([^"]+)"/m.exec(entry)?.[1]
      return name ? [{ name, version: /^version = "([^"]+)"/m.exec(entry)?.[1] ?? '', isDirect: null }] : []
    })

const requirements = (text: string): Package[] =>
  [...text.matchAll(/^[ \t]*([A-Za-z0-9][\w.-]*)(?:\[[^\]\n]*\])?[ \t]*(?:===?[ \t]*([\w.!+-]+))?/gm)].map(
    ([, name = '', version = '']) => ({ name: name.toLowerCase(), version, isDirect: null }),
  )

const goModules = (text: string): Package[] =>
  [...text.matchAll(/^(?:require[ \t]+|[ \t]+)([\w.~-]+\.[\w.~-]+\/\S+)[ \t]+(v\S+)([ \t]*\/\/ indirect)?/gm)].map(
    ([, name = '', version = '', indirect]) => ({ name, version, isDirect: !indirect }),
  )

const composerLock = (text: string): Package[] => {
  const lock = JSON.parse(text) as Json
  return [lock.packages, lock['packages-dev']]
    .flatMap((group) => (Array.isArray(group) ? (group as unknown[]) : []))
    .map((value) => ({ name: textIn(objectIn(value).name), version: textIn(objectIn(value).version), isDirect: null }))
}

const gemLock = (text: string): Package[] =>
  [...text.matchAll(/^ {4}([\w.-]+) \(([^)\s]+)\)/gm)].map(([, name = '', version = '']) => ({
    name,
    version,
    isDirect: null,
  }))

const FORMATS: Record<string, LockFormat> = {
  'package-lock.json': { registry: 'npm', read: npmLock, audit: 'npm' },
  'npm-shrinkwrap.json': { registry: 'npm', read: npmLock, audit: 'npm' },
  'pnpm-lock.yaml': { registry: 'npm', read: pnpmLock, audit: 'pnpm' },
  'yarn.lock': { registry: 'npm', read: yarnLock },
  'uv.lock': {
    registry: 'pypi',
    read: tomlLock((entry) => /^source = \{ (?:editable|virtual|directory)\b/m.test(entry)),
  },
  'poetry.lock': { registry: 'pypi', read: tomlLock(() => false) },
  'Cargo.lock': { registry: 'crates', read: tomlLock((entry) => !/^source = /m.test(entry)) },
  'go.mod': { registry: 'go', read: goModules },
  'composer.lock': { registry: 'packagist', read: composerLock },
  'Gemfile.lock': { registry: 'rubygems', read: gemLock },
}
/** Files that name packages, and that nobody here can read. */
const UNKNOWN =
  /^(?:bun\.lockb?|Pipfile|Pipfile\.lock|packages\.lock\.json|gradle\.lockfile|deno\.lock|mix\.lock|pubspec\.lock|Podfile\.lock|Package\.resolved|pom\.xml|build\.gradle(?:\.kts)?|.+\.csproj|libs\.versions\.toml)$/

/** Null for a file that does not name packages, `unknown` for one that cannot be read here. */
export function lockFormatOf(path: string): LockFormat | 'unknown' | null {
  const name = posix.basename(path)
  if (Object.hasOwn(FORMATS, name)) return FORMATS[name]!
  if (/^requirements[\w.-]*\.txt$/.test(name)) return { registry: 'pypi', read: requirements }
  return UNKNOWN.test(name) ? 'unknown' : null
}
