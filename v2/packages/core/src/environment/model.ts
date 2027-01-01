// What a project needs to run, as described in `.adlc/environment.yaml` (ADR 0014).

/** Where the description is, from the folder of the repository. */
export const ENVIRONMENT_FILE = '.adlc/environment.yaml'
/** A longer file is refused before it is read. */
export const ENVIRONMENT_MAX_LENGTH = 64 * 1024

/** The programs whose version can be asked for. A closed list, so that a file cannot name any program to be run. */
export const TOOLS = [
  'bun',
  'cargo',
  'deno',
  'dotnet',
  'git',
  'go',
  'java',
  'node',
  'npm',
  'php',
  'pnpm',
  'poetry',
  'python',
  'ruby',
  'rustc',
  'uv',
  'yarn',
] as const
export type ToolName = (typeof TOOLS)[number]

/** The package managers whose lock file is understood, with the name of that file. */
export const LOCK_FILES = {
  npm: 'package-lock.json',
  pnpm: 'pnpm-lock.yaml',
  yarn: 'yarn.lock',
  uv: 'uv.lock',
} as const
export type PackageManager = keyof typeof LOCK_FILES
export const PACKAGE_MANAGERS = Object.keys(LOCK_FILES) as PackageManager[]

export interface NeededVariable {
  name: string
  required: boolean
  /** What it is for, or where to get it. */
  help: string | null
  /** It holds the address of a database, so the check also tries to reach it. */
  database: boolean
}

export interface DescribedCommand {
  command: string
  /** From the folder of the repository. Empty for that folder itself. */
  folder: string
}

export interface DescribedService {
  name: string
  /** What a person would type. Null for a container. */
  command: string | null
  compose: { file: string; service: string } | null
  folder: string
  port: number | null
  /** A path such as `/health`, or a whole address. Without it, the service is ready when its port answers. */
  health: string | null
  /** The services that must be ready first. */
  after: string[]
  /** Only for this service. Text with placeholders such as `${port.api}`, never a secret. */
  env: Record<string, string>
}

/** What shows that a change works. */
export const CHECK_KINDS = ['test', 'lint', 'build', 'typecheck', 'format'] as const
export type CheckKind = (typeof CHECK_KINDS)[number]

export interface EnvironmentDescription {
  version: 1
  tools: { name: ToolName; version: string }[]
  packages: { manager: PackageManager; folder: string }[]
  /** Files that set variables, such as `.env`. The check reads the names in them. */
  envFiles: string[]
  variables: NeededVariable[]
  /** For every service and command. Text with placeholders, never a secret. */
  env: Record<string, string>
  services: DescribedService[]
  commands: {
    /** Makes a fresh folder usable. */
    setup: DescribedCommand[]
    /** Fills the database for development. */
    seed: DescribedCommand[]
    /** Runs before the folder of an environment is deleted. */
    cleanup: DescribedCommand[]
    /** Left out when none is described. */
  } & { [Kind in CheckKind]?: DescribedCommand[] }
}

const PLACEHOLDER = /\$\{port\.([^}]*)\}/g

/** The names of the services whose ports a text asks for. */
export const portsIn = (text: string): string[] => [...text.matchAll(PLACEHOLDER)].map((match) => match[1]!)

/** The text with the ports filled in. A service without a port leaves its placeholder. */
export const withPorts = (text: string, ports: Readonly<Record<string, number>>): string =>
  text.replace(PLACEHOLDER, (all, name: string) => (Object.hasOwn(ports, name) ? String(ports[name]) : all))

/**
 * Whether the service can listen on another port than the described one. It can when it is told its port, in its command
 * or in its own variables. For any other, a new number would only be a wish.
 */
export function canMove({ name, port, command, env }: DescribedService): boolean {
  return port !== null && [command ?? '', ...Object.values(env)].some((text) => portsIn(text).includes(name))
}

/** The services in an order in which each one comes after those it waits for. Null when they wait for each other. */
export function startOrder<Service extends Pick<DescribedService, 'name' | 'after'>>(
  services: readonly Service[],
): Service[] | null {
  const order: Service[] = []
  const waiting = [...services]
  while (waiting.length > 0) {
    const next = waiting.findIndex(({ after }) => !waiting.some(({ name }) => after.includes(name)))
    if (next < 0) return null
    order.push(...waiting.splice(next, 1))
  }
  return order
}
