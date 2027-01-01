// What the files of package managers say: name, scripts and dependencies. Versions are as written, not as installed.

export interface Dependency {
  name: string
  /** As written, such as ^4.1.0. Empty when nothing is written. */
  version: string
  isDev: boolean
}

export interface Manifest {
  name: string | null
  version: string | null
  /** Such as `node ^22`. */
  needs: string[]
  scripts: { name: string; command: string }[]
  dependencies: Dependency[]
  /** What was not followed or not understood. */
  notes: string[]
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const textOf = (value: unknown) => (typeof value === 'string' ? value : null)
const pairsOf = (value: unknown) =>
  isObject(value) ? Object.entries(value).filter((pair): pair is [string, string] => typeof pair[1] === 'string') : []

const empty = (): Manifest => ({ name: null, version: null, needs: [], scripts: [], dependencies: [], notes: [] })

function packageJson(text: string): Manifest {
  const json: unknown = JSON.parse(text.replace(/^\uFEFF/, ''))
  if (!isObject(json)) throw new Error('It is no object.')
  const groups = [
    ['dependencies', false],
    ['peerDependencies', false],
    ['optionalDependencies', false],
    ['devDependencies', true],
  ] as const
  return {
    ...empty(),
    name: textOf(json.name),
    version: textOf(json.version),
    needs: pairsOf(json.engines).map(([name, version]) => `${name} ${version}`),
    scripts: pairsOf(json.scripts).map(([name, command]) => ({ name, command })),
    dependencies: groups.flatMap(([group, isDev]) =>
      pairsOf(json[group]).map(([name, version]) => ({ name, version, isDev })),
    ),
  }
}

/** `fastapi[all]>=0.1 ; python_version > "3"` */
function pythonDependency(text: string, isDev: boolean): Dependency | null {
  const match = /^([A-Za-z0-9][\w.-]*(?:\[[^\]]*\])?)\s*(.*)$/.exec(text.trim())
  return match ? { name: match[1]!, version: match[2]!, isDev } : null
}

interface TomlEntry {
  section: string
  key: string
  value: string
}
/** The keys of a TOML file with their values as text. Enough for what package managers write. */
function tomlEntries(text: string): TomlEntry[] {
  const entries: TomlEntry[] = []
  let section = ''
  let open: TomlEntry | null = null
  for (const raw of text.split(/\r\n|\r|\n/)) {
    // A # in quotes is no comment.
    const line = raw.replace(/("(?:\\.|[^"\\])*"|'[^']*')|#.*/g, (_, quoted?: string) => quoted ?? '').trim()
    if (line === '') continue
    if (open) open.value += ` ${line}`
    else {
      const heading = /^\[\[?\s*(.+?)\s*\]\]?$/.exec(line)
      if (heading) {
        section = heading[1]!.replaceAll('"', '')
        continue
      }
      const pair = /^("[^"]+"|'[^']+'|[\w.-]+)\s*=\s*(.*)$/.exec(line)
      if (!pair) continue
      open = { section, key: pair[1]!.replace(/^["']|["']$/g, ''), value: pair[2]! }
      entries.push(open)
    }
    // An array or a table can go over several lines.
    const plain = open.value.replace(/"(?:\\.|[^"\\])*"|'[^']*'/g, '')
    if ((plain.match(/[[{]/g)?.length ?? 0) <= (plain.match(/[\]}]/g)?.length ?? 0)) open = null
  }
  return entries
}
const stringsIn = (value: string) =>
  [...value.matchAll(/"((?:\\.|[^"\\])*)"|'([^']*)'/g)].map((match) => match[1] ?? match[2] ?? '')
/** `"^1"` or `{ version = "^1", features = ["a"] }`. */
const versionIn = (value: string) =>
  (/^["']/.test(value)
    ? stringsIn(value)[0]
    : stringsIn(/\bversion\s*=\s*("[^"]*"|'[^']*')/.exec(value)?.[1] ?? '')[0]) ?? ''

function pyproject(text: string): Manifest {
  const entries = tomlEntries(text)
  const valueOf = (section: string, key: string) => {
    const found = entries.find((one) => one.section === section && one.key === key)
    return found ? (stringsIn(found.value)[0] ?? null) : null
  }
  const python = valueOf('project', 'requires-python')
  const dependencies = entries.flatMap(({ section, key, value }) => {
    if (section === 'project' && key === 'dependencies')
      return stringsIn(value).map((one) => pythonDependency(one, false))
    if (section === 'project.optional-dependencies') return stringsIn(value).map((one) => pythonDependency(one, false))
    if (section === 'dependency-groups') {
      // `{ include-group = "test" }` names a group and no package.
      const own = value.replace(/\{[^}]*\}/g, '')
      return stringsIn(own).map((one) => pythonDependency(one, true))
    }
    const poetry = /^tool\.poetry\.(?:(dev-)?dependencies|group\.[^.]+\.dependencies)$/.exec(section)
    return poetry && key !== 'python'
      ? [{ name: key, version: versionIn(value), isDev: section !== 'tool.poetry.dependencies' }]
      : []
  })
  return {
    ...empty(),
    name: valueOf('project', 'name') ?? valueOf('tool.poetry', 'name'),
    version: valueOf('project', 'version') ?? valueOf('tool.poetry', 'version'),
    needs: python ? [`python ${python}`] : [],
    scripts: entries
      .filter(({ section }) => section === 'project.scripts' || section === 'tool.poetry.scripts')
      .map(({ key, value }) => ({ name: key, command: stringsIn(value)[0] ?? '' })),
    dependencies: dependencies.filter((one) => one !== null),
  }
}

function requirements(text: string, path: string): Manifest {
  const manifest = empty()
  for (const raw of text.replace(/\\\r?\n/g, ' ').split(/\r\n|\r|\n/)) {
    const line = raw.replace(/(^|\s)#.*$/, '').trim()
    if (line === '') continue
    if (/^(-r|--requirement|-c|--constraint)\b/.test(line)) manifest.notes.push(`${line} was not followed.`)
    else if (!line.startsWith('-')) {
      const found = pythonDependency(line.replace(/\s--hash\S*/g, ''), /dev|test/i.test(path))
      if (found) manifest.dependencies.push(found)
    }
  }
  return manifest
}

function cargo(text: string): Manifest {
  const entries = tomlEntries(text)
  const valueOf = (key: string) => {
    const found = entries.find((one) => one.section === 'package' && one.key === key)
    return found ? (stringsIn(found.value)[0] ?? null) : null
  }
  const rust = valueOf('rust-version')
  return {
    ...empty(),
    name: valueOf('name'),
    version: valueOf('version'),
    needs: rust ? [`rust ${rust}`] : [],
    dependencies: entries.flatMap(({ section, key, value }) => {
      const group = /^(?:workspace\.|target\..*\.)?(dev-|build-)?dependencies$/.exec(section)
      return group ? [{ name: key, version: versionIn(value), isDev: group[1] !== undefined }] : []
    }),
  }
}

function goMod(text: string): Manifest {
  const go = /^go\s+(\S+)/m.exec(text)?.[1]
  const lines = [...text.matchAll(/^require\s*\(([\s\S]*?)^\)/gm)].flatMap((match) => match[1]!.split('\n'))
  const single = [...text.matchAll(/^require\s+([^(\s]\S*\s+\S+.*)$/gm)].map((match) => match[1]!)
  return {
    ...empty(),
    name: /^module\s+(\S+)/m.exec(text)?.[1] ?? null,
    needs: go ? [`go ${go}`] : [],
    dependencies: [...lines, ...single].flatMap((line) => {
      const match = /^\s*([^\s/][^\s]*)\s+(v\S+)/.exec(line)
      return match && !/\/\/\s*indirect/.test(line) ? [{ name: match[1]!, version: match[2]!, isDev: false }] : []
    }),
    notes: /\/\/\s*indirect/.test(text) ? ['Indirect ones are left out.'] : [],
  }
}

const READERS: [RegExp, (text: string, path: string) => Manifest][] = [
  [/(^|\/)package\.json$/, packageJson],
  [/(^|\/)pyproject\.toml$/, pyproject],
  [/(^|\/)requirements[^/]*\.txt$/, requirements],
  [/(^|\/)Cargo\.toml$/, cargo],
  [/(^|\/)go\.mod$/, goMod],
]
/** Those that nobody reads here, so that the model knows to look for itself. */
const OTHERS =
  /(^|\/)(pom\.xml|build\.gradle(\.kts)?|Gemfile|composer\.json|Pipfile|setup\.(py|cfg)|Package\.swift|mix\.exs|pubspec\.yaml|[^/]+\.(csproj|fsproj|gemspec))$/

export const isManifest = (path: string) => READERS.some(([pattern]) => pattern.test(path))
export const isOtherManifest = (path: string) => OTHERS.test(path)

/** Throws when the file cannot be understood. */
export function readManifest(path: string, text: string): Manifest {
  return READERS.find(([pattern]) => pattern.test(path))![1](text, path)
}
