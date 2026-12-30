// Proposes an `.adlc/environment.yaml` from the files that a project already has. It is a start: a person reads it before
// it is saved. No value of an example file is copied, because people do put real ones there.
import { parseYamlMapping } from '../discovery/frontmatter.js'
import {
  ENVIRONMENT_FILE,
  LOCK_FILES,
  PACKAGE_MANAGERS,
  TOOLS,
  type EnvironmentDescription,
  type NeededVariable,
  type PackageManager,
} from './model.js'
import { parseEnvironment, type DescriptionProblem } from './parse.js'
import { isVersionRange } from './versions.js'

export interface ProjectFile {
  /** From the folder of the repository, with `/`. */
  path: string
  content: string
}

export interface EnvironmentProposal {
  /** The text of the file. */
  text: string
  description: EnvironmentDescription | null
  /** Empty when it can be saved as it is. */
  problems: DescriptionProblem[]
}

const EXAMPLE_FILES = ['.env.example', '.env.sample', '.env.template']
const COMPOSE_FILES = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml']
/** The names of the files that a proposal reads. Of a lock file only its place matters. */
export const PROPOSAL_FILES: readonly string[] = [
  'package.json',
  'pyproject.toml',
  ...EXAMPLE_FILES,
  ...COMPOSE_FILES,
  ...Object.values(LOCK_FILES),
]

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const folderOf = (path: string) => (path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')
const within = (folder: string, path: string) => (folder === '' ? path : `${folder}/${path}`)
const depthOf = (path: string) => path.split('/').length
const byDepth = (a: ProjectFile, b: ProjectFile) =>
  depthOf(a.path) - depthOf(b.path) || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

interface Manifest {
  folder: string
  name: string
  node: string | null
  scripts: Record<string, string>
}

function manifestOf({ path, content }: ProjectFile): Manifest | null {
  try {
    const json = JSON.parse(content.replace(/^\uFEFF/, '')) as {
      name?: unknown
      engines?: { node?: unknown }
      scripts?: Record<string, unknown>
    } | null
    if (typeof json !== 'object' || json === null) return null
    const scripts = Object.entries(json.scripts ?? {}).filter((entry): entry is [string, string] => {
      return typeof entry[1] === 'string'
    })
    return {
      folder: folderOf(path),
      name: typeof json.name === 'string' ? json.name : '',
      node: typeof json.engines?.node === 'string' ? json.engines.node : null,
      scripts: Object.fromEntries(scripts),
    }
  } catch {
    return null
  }
}

// Variables.

interface ExampleVariable extends NeededVariable {
  /** Used to recognise addresses, and never written down. */
  example: string
}

const HEADING = /^#+\s*[-=]{2,}\s*(.+?)\s*[-=]{2,}\s*$/

/** What the first sentence says, without words that only repeat `required`. */
function helpFrom(comment: string): string | null {
  const sentences = comment.split(/(?<=[.!?])\s+|\n/).filter((sentence) => !/^(optional|required)\.?$/i.test(sentence))
  const first = sentences[0]?.trim() ?? ''
  if (first === '') return null
  return first.length > 200 ? `${first.slice(0, 197).trimEnd()}...` : first
}

/** "Optional" or "required" in the comment of a variable, or else in the heading above it. */
function requiredBy(comment: string, heading: string): boolean {
  for (const text of [comment, heading]) {
    if (/\boptional\b/i.test(text)) return false
    if (/\brequired\b/i.test(text)) return true
  }
  return true
}

/** The lines as one text. A line that ends early, although the next word had room, is the end of a sentence. */
function joined(lines: readonly string[], width: number): string {
  return lines.reduce((text, line, at) => {
    const last = lines[at - 1]
    if (last === undefined) return line
    const hadRoom = last.length + 1 + (line.split(' ')[0] ?? '').length <= width
    return `${text}${hadRoom ? '\n' : ' '}${line}`
  }, '')
}

export function variablesIn(example: string): ExampleVariable[] {
  const found = new Map<string, ExampleVariable>()
  let heading = ''
  let comment: string[] = []
  /** The last line was a variable, so a comment after it belongs to the next ones. */
  let isAfterVariable = false
  const lines = example.split(/\r?\n/).map((text) => text.trim())
  const asComment = (line: string) => line.replace(/^#+\s*/, '')
  const width = lines.reduce((most, line) => (line.startsWith('#') ? Math.max(most, asComment(line).length) : most), 0)
  for (const line of lines) {
    if (line === '') {
      comment = []
      isAfterVariable = false
      continue
    }
    if (line.startsWith('#')) {
      const title = HEADING.exec(line)?.[1]
      if (title) heading = title
      if (title || isAfterVariable) comment = []
      if (!title) comment.push(asComment(line))
      isAfterVariable = false
      continue
    }
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    isAfterVariable = true
    const [, name = '', raw = ''] = match
    const text = joined(comment, width)
    const value = raw.replace(/^(["'])(.*)\1$/, '$2')
    found.set(name, {
      name,
      required: requiredBy(text, heading),
      help: helpFrom(text),
      database: /^(postgres(ql)?|mysql|mariadb|mongodb(\+srv)?|redis|rediss|sqlserver):\/\//i.test(value),
      example: value,
    })
  }
  return [...found.values()]
}

// Services.

interface ProposedService {
  name: string
  command?: string
  compose?: { file: string; service: string }
  folder: string
  port: number | null
  after?: string[]
  env?: Record<string, string>
}

const RUNS: Record<Exclude<PackageManager, 'uv'>, string> = { npm: 'npm run', pnpm: 'pnpm run', yarn: 'yarn run' }
const INSTALLS: Record<PackageManager, string> = {
  npm: 'npm ci',
  pnpm: 'pnpm install --frozen-lockfile',
  yarn: 'yarn install --frozen-lockfile',
  uv: 'uv sync --locked',
}
const RUNS_SCRIPT = /\b(?:npm|pnpm|yarn) run ([\w:.-]+)(?:.*?(?:-w|--workspace|--filter)[ =]([@\w/.-]+))?/g

/** The text of a script, with the text of the scripts that it runs. */
function wholeScript(manifests: readonly Manifest[], manifest: Manifest, script: string, depth = 0): string {
  const text = manifest.scripts[script] ?? ''
  if (depth >= 4) return text
  const others = [...text.matchAll(RUNS_SCRIPT)].map(([, name = '', workspace]) => {
    const target = workspace
      ? manifests.find((one) => one.name === workspace || one.folder === within(manifest.folder, workspace))
      : manifest
    return target ? wholeScript(manifests, target, name, depth + 1) : ''
  })
  return [text, ...others].join('\n')
}

function serviceScripts({ scripts }: Manifest): string[] {
  // A `dev` that starts others is not a service of its own.
  if (scripts.dev && !/\bdev:|concurrently|npm-run-all|run-p\b|turbo\b/.test(scripts.dev)) return ['dev']
  const parts = Object.keys(scripts).filter((name) => /^dev:(?!all$|everything$)[\w-]+$/.test(name))
  if (parts.length > 0) return parts
  if (scripts.dev) return ['dev']
  return scripts.start ? ['start'] : []
}

const asServiceName = (name: string) =>
  name
    .replace(/^@[^/]*\//, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40) || 'app'

const LOCAL_ADDRESS = /^https?:\/\/(?:localhost|127\.0\.0\.1):(\d{1,5})(?=\/|$)/i

function servicesOf(
  manifests: readonly Manifest[],
  manifest: Manifest,
  manager: Exclude<PackageManager, 'uv'>,
  variables: readonly ExampleVariable[],
): ProposedService[] {
  return serviceScripts(manifest).map((script) => {
    const name = asServiceName(script.startsWith('dev:') ? script.slice(4) : manifest.name || nameOf(manifest.folder))
    const text = wholeScript(manifests, manifest, script)
    const written = /(?:--port|-p)[ =](\d{2,5})\b|\bPORT=(\d{2,5})\b/.exec(text)
    const address = variables.find((one) => one.name === `${name.toUpperCase().replaceAll('-', '_')}_URL`)
    const isNext = /\bnext (?:dev|start)\b/.test(text)
    const usual = isNext ? 3000 : null
    const port = Number(written?.[1] ?? written?.[2] ?? LOCAL_ADDRESS.exec(address?.example ?? '')?.[1] ?? usual)
    return {
      name,
      command: `${RUNS[manager]} ${script}`,
      folder: manifest.folder,
      port: port || null,
      // Next.js reads PORT, unless its script names a port.
      ...(isNext && !written && { env: { PORT: `\${port.${name}}` } }),
    }
  })
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

function composeServices({ path, content }: ProjectFile): ProposedService[] {
  const services = parseYamlMapping(content)?.services
  if (!isRecord(services)) return []
  return Object.entries(services).flatMap(([service, about]) => {
    // What is built from the project itself is started from its scripts.
    if (!isRecord(about) || about.build !== undefined) return []
    const first: unknown = Array.isArray(about.ports) ? about.ports[0] : undefined
    const published = isRecord(first) ? first.published : first
    const plain = String(published ?? '').replace(/\$\{[^}]*?:?-(\w+)\}/g, '$1')
    const port = Number(/(?:^|:)(\d{1,5}):\d{1,5}(?:\/\w+)?$/.exec(plain)?.[1] ?? (/^\d+$/.test(plain) ? plain : 0))
    const after = Array.isArray(about.depends_on) ? about.depends_on : Object.keys(about.depends_on ?? {})
    return [
      {
        name: asServiceName(service),
        compose: { file: path, service },
        folder: '',
        port: port || null,
        after: after.map((name) => asServiceName(String(name))),
      },
    ]
  })
}

// The text.

/** A value as YAML. In quotes unless nobody could read it as something else. */
const scalar = (value: string) =>
  /^[A-Za-z][\w./@-]*(?: [\w./@:=-]*[\w./@=-])*$/.test(value) && !/^(true|false|null|yes|no|on|off|y|n)$/i.test(value)
    ? value
    : `'${value.replaceAll("'", "''")}'`

/** A section of the file, or nothing when it has no lines. */
const section = (title: string, comment: string, lines: string[]): string[] =>
  lines.length === 0 ? [] : ['', `# ${comment}`, `${title}:`, ...lines]

const inFolder = (folder: string) => (folder === '' ? [] : [`folder: ${scalar(folder)}`])
const block = (first: string, others: string[], indent: string) => [
  `${indent}- ${first}`,
  ...others.map((line) => `${indent}  ${line}`),
]

export function proposeEnvironment(
  files: readonly ProjectFile[],
  /** Without the driver for containers, nothing from a compose file is proposed. */
  { containers = false }: { containers?: boolean } = {},
): EnvironmentProposal {
  const sorted = [...files].sort(byDepth)
  const named = (names: readonly string[]) => sorted.filter(({ path }) => names.includes(nameOf(path)))
  const manifests = named(['package.json']).flatMap((file) => manifestOf(file) ?? [])
  const packages = PACKAGE_MANAGERS.flatMap((manager) =>
    named([LOCK_FILES[manager]]).map(({ path }) => ({ manager, folder: folderOf(path) })),
  )
  const examples = named(EXAMPLE_FILES)
  const variables = [
    ...new Map(examples.flatMap(({ content }) => variablesIn(content)).map((one) => [one.name, one])).values(),
  ]

  const tools = new Map<string, string>()
  const node = manifests.find((manifest) => manifest.node !== null)?.node
  if (manifests.length > 0) tools.set('node', node && isVersionRange(node) ? node : '*')
  const python = named(['pyproject.toml'])
  if (python.length > 0) {
    const wanted = python.map(({ content }) => /^requires-python\s*=\s*["']([^"']+)["']/m.exec(content)?.[1])
    const range = wanted.find((text) => text !== undefined)
    tools.set('python', range && isVersionRange(range) ? range : '*')
  }
  // npm comes with Node.
  for (const { manager } of packages) if (manager !== 'npm') tools.set(manager, '*')

  const services = new Map<string, ProposedService>()
  const add = (service: ProposedService) => {
    let name = service.name
    for (let number = 2; services.has(name); number++) name = `${service.name}-${number}`
    services.set(name, { ...service, name })
  }
  if (containers) for (const file of named(COMPOSE_FILES)) composeServices(file).forEach(add)
  for (const { manager, folder } of packages) {
    const manifest = manifests.find((one) => one.folder === folder)
    if (manifest && manager !== 'uv') servicesOf(manifests, manifest, manager, variables).forEach(add)
  }

  // An address of a described service follows its port.
  const env = new Map<string, string>()
  for (const { name, example } of variables) {
    const port = Number(LOCAL_ADDRESS.exec(example)?.[1])
    const service = [...services.values()].find((one) => one.port === port)
    if (service) env.set(name, example.replace(`:${port}`, `:\${port.${service.name}}`))
  }

  const seeds = packages.flatMap(({ manager, folder }) => {
    const scripts = manifests.find((one) => one.folder === folder)?.scripts ?? {}
    const wanted = [
      ['db:migrate', 'migrate'],
      ['db:seed', 'seed'],
    ].flatMap((names) => names.find((name) => scripts[name] !== undefined) ?? [])
    return manager === 'uv' ? [] : wanted.map((name) => ({ command: `${RUNS[manager]} ${name}`, folder }))
  })

  const commandLines = (kind: string, commands: { command: string; folder: string }[]) =>
    commands.length === 0
      ? []
      : [
          `  ${kind}:`,
          ...commands.flatMap(({ command, folder }) => block(`command: ${scalar(command)}`, inFolder(folder), '    ')),
        ]
  const asInline = (names: readonly string[]) => `[${names.join(', ')}]`
  const text = [
    `# What this project needs to run (${ENVIRONMENT_FILE}). ADLC checks it, and starts the services in VS Code.`,
    '# It holds names of variables and never their values.',
    'version: 1',
    ...section(
      'tools',
      'Programs and their versions.',
      TOOLS.filter((name) => tools.has(name)).map((name) => `  ${name}: ${scalar(tools.get(name)!)}`),
    ),
    ...section(
      'packages',
      'Folders whose packages have to be installed as their lock file says.',
      packages.flatMap(({ manager, folder }) => block(`manager: ${manager}`, inFolder(folder), '  ')),
    ),
    ...section(
      'envFiles',
      'Files that set variables. The check reads which names are in them, and the values stay on the computer.',
      examples.map(({ path }) => `  - ${scalar(within(folderOf(path), '.env'))}`),
    ),
    ...section(
      'variables',
      'Without a word about it, a variable is required.',
      variables
        .filter(({ name }) => !env.has(name))
        .flatMap(({ name, required, help, database }) => {
          const fields = [
            ...(required ? [] : ['required: false']),
            ...(database ? ['database: true'] : []),
            ...(help ? [`help: ${scalar(help)}`] : []),
          ]
          return [`  ${name}:`, ...fields.map((field) => `    ${field}`)]
        }),
    ),
    ...section(
      'env',
      'Set for every service. A port is filled in when the service starts.',
      [...env].map(([name, value]) => `  ${name}: ${scalar(value)}`),
    ),
    ...section(
      'services',
      'Started in VS Code. A service can use another port only when it gets the port in its command or its env.',
      [...services.values()].flatMap(({ name, command, compose, folder, port, after = [], env: own = {} }) => [
        `  ${name}:`,
        ...(command ? [`    command: ${scalar(command)}`] : []),
        ...(compose
          ? ['    compose:', `      file: ${scalar(compose.file)}`, `      service: ${scalar(compose.service)}`]
          : []),
        ...inFolder(folder).map((line) => `    ${line}`),
        ...(port ? [`    port: ${port}`] : []),
        ...(after.length > 0 ? [`    after: ${asInline(after)}`] : []),
        ...(Object.keys(own).length > 0
          ? ['    env:', ...Object.entries(own).map(([key, value]) => `      ${key}: ${scalar(value)}`)]
          : []),
      ]),
    ),
    ...section('commands', 'Run only when a person asks for them.', [
      ...commandLines(
        'setup',
        packages.map(({ manager, folder }) => ({ command: INSTALLS[manager], folder })),
      ),
      ...commandLines('seed', seeds),
    ]),
    '',
  ].join('\n')
  return { text, ...parseEnvironment(text) }
}
