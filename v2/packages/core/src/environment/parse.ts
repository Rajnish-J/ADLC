// Reads `.adlc/environment.yaml` and says what is wrong with it. No message repeats a value of the file, because the
// value could be the secret that should not be there.
import { isPlainText, redactSecrets, SECRET_NAMES_PATTERN } from '../redact.js'
import { staysInFolder } from '../paths.js'
import { findSecrets } from '../secrets.js'
import { loadWithLines, YamlProblem, type LocatedYaml, type YamlPath } from './lines.js'
import {
  CHECK_KINDS,
  ENVIRONMENT_MAX_LENGTH,
  LOCK_FILES,
  PACKAGE_MANAGERS,
  portsIn,
  startOrder,
  TOOLS,
  type DescribedCommand,
  type DescribedService,
  type EnvironmentDescription,
  type NeededVariable,
  type PackageManager,
  type ToolName,
} from './model.js'
import { isVersionRange } from './versions.js'

export interface DescriptionProblem {
  /** From 1. */
  line: number
  message: string
}

export type ParsedDescription =
  { description: EnvironmentDescription; problems: [] } | { description: null; problems: DescriptionProblem[] }

const VARIABLE_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,99}$/
const SERVICE_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
const IS_SECRET_NAME = new RegExp(`${SECRET_NAMES_PATTERN}$`, 'i')
const ADDRESS_WITH_PASSWORD = /[a-z][a-z0-9+.-]*:\/\/[^@/\s:]*:[^@/\s]+@/i
/** `$NAME`, `${NAME}` and `%NAME%`: a command may name a variable that holds a secret. */
const REFERENCE = /\$\{[^}]*\}|\$[A-Za-z_]\w*|%[A-Za-z_]\w*%/g

const PROBLEMS_MAX = 20
const MAX = { variables: 200, services: 20, commands: 10, files: 10, text: 1_000, help: 300 }

const NAMES_ONLY =
  'has a value. This file holds only the names of variables. Put the value in your .env file, which git ignores.'

type Mapping = Record<string, unknown>
const isMapping = (value: unknown): value is Mapping =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** Whether a text of the file says something that only one person should know. */
const holdsSecret = (text: string) => {
  const own = text.replace(REFERENCE, '""')
  return ADDRESS_WITH_PASSWORD.test(own) || redactSecrets(own) !== own
}

class Reader {
  readonly problems: DescriptionProblem[] = []

  constructor(private readonly yaml: LocatedYaml) {}

  say(path: YamlPath, message: string): void {
    this.problems.push({ line: this.yaml.lineOf(path), message })
  }

  /** An empty mapping when nothing is there. */
  mapping(value: unknown, path: YamlPath, what: string): Mapping {
    if (value === undefined || value === null) return {}
    if (isMapping(value)) return value
    this.say(path, `${what} must be a list of names with a colon, such as "name: ...".`)
    return {}
  }

  fields(value: Mapping, path: YamlPath, known: readonly string[]): void {
    for (const name of Object.keys(value)) {
      if (known.includes(name)) continue
      this.say([...path, name], `"${short(name)}" is not known here. Known are: ${known.join(', ')}.`)
    }
  }

  list(value: unknown, path: YamlPath, what: string, max: number): unknown[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) {
      this.say(path, `${what} must be a list, with a "-" before each entry.`)
      return []
    }
    if (value.length > max) this.say(path, `${what} can have up to ${max} entries.`)
    return value.slice(0, max)
  }

  text(value: unknown, path: YamlPath, what: string, max = MAX.text): string | null {
    const text = typeof value === 'number' || typeof value === 'boolean' ? String(value) : value
    // eslint-disable-next-line no-control-regex
    if (typeof text !== 'string' || !isPlainText(text) || /[\u0000-\u001f\u007f]/.test(text.trim())) {
      this.say(path, `${what} must be one line of text.`)
      return null
    }
    if (text.trim() === '') {
      this.say(path, `${what} is empty.`)
      return null
    }
    if (text.length > max) {
      this.say(path, `${what} can have up to ${max} characters.`)
      return null
    }
    return text.trim()
  }

  /** Text that a program gets, so it could be a place for a secret. */
  openText(value: unknown, path: YamlPath, what: string): string | null {
    const text = this.text(value, path, what)
    if (text === null || !holdsSecret(text)) return text
    this.say(path, `${what} holds what looks like a secret. Name a variable instead, such as $API_KEY.`)
    return null
  }

  flag(value: unknown, path: YamlPath, what: string, usual: boolean): boolean {
    if (value === undefined || value === null) return usual
    if (typeof value === 'boolean') return value
    this.say(path, `${what} must be true or false.`)
    return usual
  }

  path(value: unknown, path: YamlPath, what: string): string {
    if (value === undefined || value === null || value === '.') return ''
    const text = this.text(value, path, what, 500)
    if (text === null) return ''
    if (!staysInFolder(text)) {
      this.say(path, `${what} must be inside the repository, and written from its folder.`)
      return ''
    }
    return text.replaceAll('\\', '/').replace(/^\.\//, '').replace(/\/+$/, '')
  }
}

const short = (name: string) => (name.length > 40 ? `${name.slice(0, 40)}...` : name)

function readTools(reader: Reader, value: unknown): EnvironmentDescription['tools'] {
  return Object.entries(reader.mapping(value, ['tools'], 'tools')).flatMap(([name, range]) => {
    const path = ['tools', name]
    if (!(TOOLS as readonly string[]).includes(name)) {
      reader.say(path, `The tool "${short(name)}" is not known. Known are: ${TOOLS.join(', ')}.`)
      return []
    }
    const version = range === null ? '*' : reader.text(range, path, `The version of ${name}`, 100)
    if (version === null) return []
    if (!isVersionRange(version)) {
      reader.say(path, `The version of ${name} is not understood. Write it like ">=22.13", "^22.13 || >=24" or "*".`)
      return []
    }
    return [{ name: name as ToolName, version }]
  })
}

function readPackages(reader: Reader, value: unknown): EnvironmentDescription['packages'] {
  return reader.list(value, ['packages'], 'packages', MAX.files).flatMap((entry, at) => {
    const path = ['packages', at]
    const fields = reader.mapping(entry, path, 'An entry of packages')
    reader.fields(fields, path, ['manager', 'folder'])
    const manager = fields.manager as PackageManager
    if (!PACKAGE_MANAGERS.includes(manager)) {
      const known = PACKAGE_MANAGERS.map((name) => `${name} (${LOCK_FILES[name]})`)
      reader.say([...path, 'manager'], `Give a "manager". Known are: ${known.join(', ')}.`)
      return []
    }
    return [{ manager, folder: reader.path(fields.folder, [...path, 'folder'], 'folder') }]
  })
}

function readVariables(reader: Reader, value: unknown): NeededVariable[] {
  const variables = Object.entries(reader.mapping(value, ['variables'], 'variables'))
  if (variables.length > MAX.variables) reader.say(['variables'], `Name up to ${MAX.variables} variables.`)
  return variables.slice(0, MAX.variables).flatMap(([name, about]) => {
    const path = ['variables', name]
    if (!VARIABLE_NAME.test(name)) {
      reader.say(path, 'The name of a variable has only letters, digits and "_", and does not begin with a digit.')
      return []
    }
    if (about !== null && !isMapping(about)) {
      reader.say(path, `${name} ${NAMES_ONLY}`)
      return []
    }
    const fields = about ?? {}
    const known = ['required', 'help', 'database']
    for (const field of ['value', 'default', 'example']) {
      if (field in fields) reader.say([...path, field], `${name} ${NAMES_ONLY}`)
    }
    const others = Object.fromEntries(
      Object.entries(fields).filter(([field]) => !['value', 'default', 'example'].includes(field)),
    )
    reader.fields(others, path, known)
    const help = fields.help ?? null
    const required = reader.flag(fields.required, [...path, 'required'], 'required', true)
    const database = reader.flag(fields.database, [...path, 'database'], 'database', false)
    const text = help === null ? null : reader.text(help, [...path, 'help'], 'help', MAX.help)
    return [{ name, required, help: text, database }]
  })
}

function readEnv(reader: Reader, value: unknown, path: YamlPath): Record<string, string> {
  const env: [string, string][] = []
  for (const [name, content] of Object.entries(reader.mapping(value, path, 'env'))) {
    const at = [...path, name]
    if (!VARIABLE_NAME.test(name)) {
      reader.say(at, 'The name of a variable has only letters, digits and "_", and does not begin with a digit.')
    } else if (IS_SECRET_NAME.test(name)) {
      reader.say(at, `${name} sounds like a secret. List its name under "variables", without a value.`)
    } else {
      const text = reader.openText(content, at, name)
      if (text !== null) env.push([name, text])
    }
  }
  return Object.fromEntries(env)
}

function readCommands(reader: Reader, value: unknown, path: YamlPath): DescribedCommand[] {
  return reader.list(value, path, String(path.at(-1)), MAX.commands).flatMap((entry, at) => {
    const here = [...path, at]
    const fields = typeof entry === 'string' ? { command: entry } : reader.mapping(entry, here, 'A command')
    reader.fields(fields, here, ['command', 'folder'])
    const command = reader.openText(fields.command, [...here, 'command'], 'The command')
    const folder = reader.path((fields as Mapping).folder, [...here, 'folder'], 'folder')
    return command === null ? [] : [{ command, folder }]
  })
}

function readHealth(reader: Reader, value: unknown, path: YamlPath): string | null {
  if (value === undefined || value === null) return null
  const text = reader.openText(value, path, 'health')
  if (text === null) return null
  // An address on another computer would make every check a call to somebody else.
  const isHere = /^\/(?!\/)/.test(text) || /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(text)
  if (isHere && !/\s/.test(text)) return text
  reader.say(path, 'health must be a path such as /health, or an address on this computer (http://127.0.0.1:...).')
  return null
}

function readServices(reader: Reader, value: unknown): DescribedService[] {
  const entries = Object.entries(reader.mapping(value, ['services'], 'services'))
  if (entries.length > MAX.services) reader.say(['services'], `Describe up to ${MAX.services} services.`)
  return entries.slice(0, MAX.services).flatMap(([name, about]) => {
    const path = ['services', name]
    if (!SERVICE_NAME.test(name)) {
      reader.say(path, 'The name of a service has only small letters, digits and "-", and up to 40 of them.')
      return []
    }
    const fields = reader.mapping(about, path, `The service ${name}`)
    reader.fields(fields, path, ['command', 'compose', 'folder', 'port', 'health', 'after', 'env'])
    const hasCompose = fields.compose !== undefined && fields.compose !== null
    const hasCommand = fields.command !== undefined && fields.command !== null
    if (hasCompose === hasCommand) {
      reader.say(path, `The service ${name} needs either a "command" or a "compose".`)
    }
    let compose: DescribedService['compose'] = null
    if (hasCompose) {
      const at = [...path, 'compose']
      const parts = reader.mapping(fields.compose, at, 'compose')
      reader.fields(parts, at, ['file', 'service'])
      const file = reader.path(parts.file, [...at, 'file'], 'file')
      if (file === '') reader.say(at, 'Give the "file" with the containers, such as docker-compose.yml.')
      const service = parts.service === undefined ? name : reader.text(parts.service, [...at, 'service'], 'service', 63)
      // It becomes an argument of a program, so it must not look like an option.
      if (service !== null && !/^[A-Za-z0-9][\w.-]*$/.test(service)) {
        reader.say([...at, 'service'], 'service must be a name of the compose file.')
      }
      compose = { file, service: service ?? name }
    }
    const port = fields.port ?? null
    const isPort = typeof port === 'number' && Number.isInteger(port) && port >= 1 && port <= 65_535
    if (port !== null && !isPort) reader.say([...path, 'port'], 'port must be a number from 1 to 65535.')
    const health = readHealth(reader, fields.health, [...path, 'health'])
    if (health?.startsWith('/') && port === null) {
      reader.say([...path, 'health'], 'Give the service a "port", or write the whole address.')
    }
    return [
      {
        name,
        command: hasCommand ? reader.openText(fields.command, [...path, 'command'], 'The command') : null,
        compose,
        folder: reader.path(fields.folder, [...path, 'folder'], 'folder'),
        port: isPort ? port : null,
        health,
        after: reader
          .list(fields.after, [...path, 'after'], 'after', MAX.services)
          .flatMap((other, at) => reader.text(other, [...path, 'after', at], 'after', 40) ?? []),
        env: readEnv(reader, fields.env, [...path, 'env']),
      },
    ]
  })
}

/** The services that wait for each other, in the order of waiting. */
function circleIn(services: readonly DescribedService[]): string[] {
  const byName = new Map(services.map((service) => [service.name, service]))
  /** Those that lead to no circle, so nothing is walked twice. */
  const done = new Set<string>()
  const follow = (name: string, seen: string[]): string[] | null => {
    if (seen.includes(name)) return [...seen.slice(seen.indexOf(name)), name]
    if (done.has(name)) return null
    for (const next of byName.get(name)?.after ?? []) {
      const circle = follow(next, [...seen, name])
      if (circle) return circle
    }
    done.add(name)
    return null
  }
  for (const { name } of services) {
    const circle = follow(name, [])
    if (circle) return circle
  }
  return []
}

function checkServices(reader: Reader, services: DescribedService[], names: readonly string[]): void {
  for (const { name, after } of services) {
    after.forEach((other, at) => {
      if (names.includes(other)) return
      reader.say(['services', name, 'after', at], `${name} waits for "${short(other)}", which is not described.`)
    })
  }
  const known = services.map((service) => ({ ...service, after: service.after.filter((name) => names.includes(name)) }))
  if (startOrder(known) === null) {
    const circle = circleIn(known)
    const [first, ...others] = circle
    reader.say(
      ['services', first!, 'after'],
      others.length === 1
        ? `${first} waits for itself.`
        : `These services wait for each other: ${circle.join(' -> ')}. Remove one of them from "after".`,
    )
  }
  const ports = new Map<number, string>()
  for (const { name, port } of services) {
    if (port === null) continue
    const other = ports.get(port)
    if (other) reader.say(['services', name, 'port'], `${name} and ${other} have the same port.`)
    else ports.set(port, name)
  }
}

/** Every `${port.x}` must name a service with a port. */
function checkPlaceholders(reader: Reader, description: EnvironmentDescription): void {
  const withPort = description.services.filter(({ port }) => port !== null).map(({ name }) => name)
  const check = (text: string | null, path: YamlPath) => {
    for (const name of portsIn(text ?? '')) {
      if (withPort.includes(name)) continue
      reader.say(path, `\${port.${short(name)}} names a service that is not described or has no port.`)
    }
  }
  for (const [name, text] of Object.entries(description.env)) check(text, ['env', name])
  for (const service of description.services) {
    const path = ['services', service.name]
    check(service.command, [...path, 'command'])
    check(service.health, [...path, 'health'])
    for (const [name, text] of Object.entries(service.env)) check(text, [...path, 'env', name])
  }
  for (const [kind, commands] of Object.entries(description.commands)) {
    commands.forEach(({ command }, at) => check(command, ['commands', kind, at]))
  }
}

function read(reader: Reader, root: Mapping): EnvironmentDescription {
  const known = ['version', 'tools', 'packages', 'envFiles', 'variables', 'env', 'services', 'commands']
  reader.fields(root, [], known)
  if (root.version !== 1) {
    const isNewer = typeof root.version === 'number' && root.version > 1
    reader.say(
      ['version'],
      isNewer ? 'This version is newer than this ADLC knows. Update it.' : 'Begin with "version: 1".',
    )
  }
  const services = readServices(reader, root.services)
  const names = Object.keys(isMapping(root.services) ? root.services : {})
  checkServices(reader, services, names)
  const commands = reader.mapping(root.commands, ['commands'], 'commands')
  reader.fields(commands, ['commands'], ['setup', 'seed', 'cleanup', ...CHECK_KINDS])
  const description: EnvironmentDescription = {
    version: 1,
    tools: readTools(reader, root.tools),
    packages: readPackages(reader, root.packages),
    envFiles: reader
      .list(root.envFiles, ['envFiles'], 'envFiles', MAX.files)
      .map((file, at) => reader.path(file, ['envFiles', at], 'A file of envFiles'))
      .filter((file) => file !== ''),
    variables: readVariables(reader, root.variables),
    env: readEnv(reader, root.env, ['env']),
    services,
    commands: {
      setup: readCommands(reader, commands.setup, ['commands', 'setup']),
      seed: readCommands(reader, commands.seed, ['commands', 'seed']),
      cleanup: readCommands(reader, commands.cleanup, ['commands', 'cleanup']),
      ...Object.fromEntries(
        CHECK_KINDS.filter((kind) => commands[kind] !== undefined).map((kind) => [
          kind,
          readCommands(reader, commands[kind], ['commands', kind]),
        ]),
      ),
    },
  }
  checkPlaceholders(reader, description)
  return description
}

/** The description in the text of the file, or everything that has to be corrected first. */
export function parseEnvironment(source: string): ParsedDescription {
  const refuse = (problems: DescriptionProblem[]): ParsedDescription => ({ description: null, problems })
  if (source.length > ENVIRONMENT_MAX_LENGTH) {
    return refuse([{ line: 1, message: `The file is longer than ${ENVIRONMENT_MAX_LENGTH / 1024} KB.` }])
  }
  const text = source.replace(/^\uFEFF/, '')
  const empty = { line: 1, message: 'The file is empty. Begin with "version: 1".' }
  if (text.trim() === '') return refuse([empty])
  let yaml: LocatedYaml
  try {
    yaml = loadWithLines(text)
  } catch (error) {
    if (error instanceof YamlProblem) return refuse([{ line: error.line, message: error.message }])
    throw error
  }
  const reader = new Reader(yaml)
  if (!isMapping(yaml.value)) return refuse([empty])
  const description = read(reader, yaml.value)
  // Also in comments, which no field of the description holds.
  for (const { at } of findSecrets(text)) {
    const line = text.slice(0, at).split('\n').length
    if (reader.problems.some((problem) => problem.line === line)) continue
    reader.problems.push({
      line,
      message: 'This looks like a secret. Remove it here, and make it invalid if it was ever pushed.',
    })
  }
  if (reader.problems.length === 0) return { description, problems: [] }
  return refuse(reader.problems.sort((a, b) => a.line - b.line).slice(0, PROBLEMS_MAX))
}
