// Environments of a project: what it needs, whether a computer has it, and what runs there (ADR 0014). No schema here has
// a place for the value of a variable or for the full path of a folder.
import { isPlainText, staysInFolder } from '@adlc/core'
import { z } from 'zod'

// The settings of a project.

/** How a service may be started. Containers also need the setting of the computer and a yes of the person. */
export const ENVIRONMENT_DRIVERS = ['process', 'container'] as const
export const EnvironmentDriverSchema = z.enum(ENVIRONMENT_DRIVERS)
export type EnvironmentDriver = z.infer<typeof EnvironmentDriverSchema>

/** The setting `environment` of a project. */
export const EnvironmentSettingsSchema = z.strictObject({
  /** Runs wait at their start until the check of the environment passes. */
  checkBeforeRun: z.boolean().default(false),
  drivers: z
    .array(EnvironmentDriverSchema)
    .min(1, 'Allow at least one way to start a service.')
    .refine((drivers) => new Set(drivers).size === drivers.length, 'Name each way once.')
    .default(['process']),
})
export type EnvironmentSettings = z.infer<typeof EnvironmentSettingsSchema>

/** What the settings of a project say about environments. Without a setting, or with one that cannot be read, the safe one. */
export const environmentSettingsOf = (settings: Record<string, unknown>): EnvironmentSettings =>
  EnvironmentSettingsSchema.safeParse(settings.environment ?? {}).data ?? {
    checkBeforeRun: false,
    drivers: ['process'],
  }

// The description, as `@adlc/core/environment` reads it from the repository.

const DescribedCommandSchema = z.object({ command: z.string(), folder: z.string() })
const VariablesSchema = z.record(z.string(), z.string())

export const EnvironmentDescriptionSchema = z.object({
  version: z.literal(1),
  tools: z.array(z.object({ name: z.string(), version: z.string() })),
  packages: z.array(z.object({ manager: z.string(), folder: z.string() })),
  envFiles: z.array(z.string()),
  /** Names only. */
  variables: z.array(
    z.object({ name: z.string(), required: z.boolean(), help: z.string().nullable(), database: z.boolean() }),
  ),
  /** Text that is not secret, with placeholders for ports. */
  env: VariablesSchema,
  services: z.array(
    z.object({
      name: z.string(),
      command: z.string().nullable(),
      compose: z.object({ file: z.string(), service: z.string() }).nullable(),
      folder: z.string(),
      port: z.int().nullable(),
      health: z.string().nullable(),
      after: z.array(z.string()),
      env: VariablesSchema,
    }),
  ),
  commands: z.object({
    setup: z.array(DescribedCommandSchema),
    seed: z.array(DescribedCommandSchema),
    cleanup: z.array(DescribedCommandSchema),
    test: z.array(DescribedCommandSchema).optional(),
    lint: z.array(DescribedCommandSchema).optional(),
    build: z.array(DescribedCommandSchema).optional(),
    typecheck: z.array(DescribedCommandSchema).optional(),
    format: z.array(DescribedCommandSchema).optional(),
  }),
})
export type DescribedEnvironment = z.infer<typeof EnvironmentDescriptionSchema>

// A computer, and what was found on it.

const line = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    // eslint-disable-next-line no-control-regex
    .refine((text) => isPlainText(text) && !/[\u0000-\u001f\u007f]/.test(text), 'Write it in one line.')

export const COMPUTER_PLATFORMS = ['windows', 'macos', 'linux', 'other'] as const
export const ComputerPlatformSchema = z.enum(COMPUTER_PLATFORMS)
export type ComputerPlatform = z.infer<typeof ComputerPlatformSchema>

/** What VS Code says about the computer it runs on. */
export const ThisComputerSchema = z.strictObject({
  /** Made up on the computer when ADLC is used there for the first time. It says nothing about the computer. */
  key: z.uuid(),
  /** Shown only to the person whose computer it is. */
  name: line(100),
  platform: ComputerPlatformSchema,
})
export type ThisComputer = z.infer<typeof ThisComputerSchema>

/** A computer is shown as offline after this many seconds without a word from it. */
export const COMPUTER_OFFLINE_SECONDS = 90

export const ComputerSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  platform: ComputerPlatformSchema,
  isOnline: z.boolean(),
  lastSeenAt: z.iso.datetime(),
})
export type Computer = z.infer<typeof ComputerSchema>

export const CHECK_ITEM_KINDS = ['description', 'tool', 'package', 'variable', 'port', 'service'] as const
export const CheckItemKindSchema = z.enum(CHECK_ITEM_KINDS)
export type CheckItemKind = z.infer<typeof CheckItemKindSchema>

/** `note`: worth knowing, but it does not stop a run, for example an optional variable that is not set. */
export const CHECK_ITEM_STATUSES = ['ok', 'missing', 'problem', 'note'] as const
export const CheckItemStatusSchema = z.enum(CHECK_ITEM_STATUSES)
export type CheckItemStatus = z.infer<typeof CheckItemStatusSchema>

/** One line of a check. */
export const CheckItemSchema = z
  .strictObject({
    kind: CheckItemKindSchema,
    /** Of the tool, the variable or the service. */
    name: line(200),
    status: CheckItemStatusSchema,
    /** What was found, for example "24.1.0, wanted: >=22.13". Never the value of a variable. */
    detail: line(500).nullable(),
    /** What to do next. */
    fix: line(500).nullable(),
  })
  .refine(({ status, fix }) => fix !== null || (status !== 'missing' && status !== 'problem'), {
    path: ['fix'],
    message: 'Say what to do about it.',
  })
export type CheckItem = z.infer<typeof CheckItemSchema>

/** Whether a run can start: nothing is missing and nothing is wrong. */
export const checkPasses = (items: readonly Pick<CheckItem, 'status'>[]): boolean =>
  items.every(({ status }) => status === 'ok' || status === 'note')

export const CHECK_ITEMS_MAX = 300

/** The name of a folder, without where it is. */
export const FolderNameSchema = line(200).refine(
  (name) => staysInFolder(name) && !/[\\/]/.test(name),
  'Give the name of the folder, without its path.',
)

export const EnvironmentCheckSchema = z.object({
  id: z.uuid(),
  computerId: z.uuid(),
  /** The run that waited for it. Null when a person or an agent asked. */
  runId: z.uuid().nullable(),
  folderName: z.string(),
  passed: z.boolean(),
  items: z.array(CheckItemSchema),
  checkedAt: z.iso.datetime(),
})
export type EnvironmentCheck = z.infer<typeof EnvironmentCheckSchema>

// What runs on a computer.

export const ENVIRONMENT_STATUSES = ['starting', 'running', 'failed', 'stopped'] as const
export const EnvironmentStatusSchema = z.enum(ENVIRONMENT_STATUSES)
export type EnvironmentStatus = z.infer<typeof EnvironmentStatusSchema>

/** A service of a running environment. */
export const RunningServiceSchema = z.strictObject({
  name: line(40),
  status: EnvironmentStatusSchema,
  port: z.int().min(1).max(65_535).nullable(),
})
export type RunningService = z.infer<typeof RunningServiceSchema>

export const RunEnvironmentSchema = z.object({
  id: z.uuid(),
  computerId: z.uuid(),
  /** Null when a person started it without a run. */
  runId: z.uuid().nullable(),
  folderName: z.string(),
  /** It has a worktree and ports of its own. */
  isOwn: z.boolean(),
  status: EnvironmentStatusSchema,
  services: z.array(RunningServiceSchema),
  /** Another environment on the computer uses the same database. Found out there, and only the answer is sent. */
  sharesDatabase: z.boolean(),
  startedAt: z.iso.datetime(),
  stoppedAt: z.iso.datetime().nullable(),
})
export type RunEnvironment = z.infer<typeof RunEnvironmentSchema>
