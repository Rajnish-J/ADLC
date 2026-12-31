// What VS Code reports about environments, and what the platform answers about them. Apart from environments.ts, because
// this needs the runs and the runs need that.
import { z } from 'zod'
import {
  CHECK_ITEMS_MAX,
  CheckItemSchema,
  ComputerSchema,
  EnvironmentCheckSchema,
  EnvironmentDescriptionSchema,
  EnvironmentStatusSchema,
  FolderNameSchema,
  RunEnvironmentSchema,
  RunningServiceSchema,
  ThisComputerSchema,
} from './environments.js'
import { RunClientIdSchema } from './runs.js'

/** The body of POST /projects/:key/environment/checks. */
export const ReportCheckInputSchema = z.strictObject({
  computer: ThisComputerSchema,
  folderName: FolderNameSchema,
  items: z.array(CheckItemSchema).min(1).max(CHECK_ITEMS_MAX),
  /** The run that waits for it, or that an agent works on, with the window that has that run. */
  run: z.strictObject({ id: z.uuid(), clientId: RunClientIdSchema }).optional(),
})
export type ReportCheckInput = z.infer<typeof ReportCheckInputSchema>

/** The most services an environment can report. The description allows fewer. */
const SERVICES_MAX = 100

/** The body of PUT /projects/:key/environment/running/:id. The id is made on the computer. */
export const ReportEnvironmentInputSchema = z.strictObject({
  computer: ThisComputerSchema,
  runId: z.uuid().nullable(),
  folderName: FolderNameSchema,
  isOwn: z.boolean(),
  status: EnvironmentStatusSchema,
  services: z.array(RunningServiceSchema).max(SERVICES_MAX),
  sharesDatabase: z.boolean(),
  startedAt: z.iso.datetime(),
})
export type ReportEnvironmentInput = z.infer<typeof ReportEnvironmentInputSchema>

/**
 * The body of PUT /me/computers/running: every environment that still runs on the computer. The others that the platform
 * knows from there are gone, for example after a crash.
 */
export const StillRunningInputSchema = z.strictObject({
  computer: ThisComputerSchema,
  ids: z.array(z.uuid()).max(200),
})
export type StillRunningInput = z.infer<typeof StillRunningInputSchema>

/** The answer of GET /projects/:key/environment/computers: only those of the person who asks. */
export const MyComputersSchema = z.object({
  computers: z.array(ComputerSchema.extend({ lastCheck: EnvironmentCheckSchema.nullable() })),
  /** The newest first: all that run, and those that stopped in the last days. */
  environments: z.array(RunEnvironmentSchema),
})
export type MyComputers = z.infer<typeof MyComputersSchema>

/**
 * `no_repository`: none is linked. `not_loaded`: its files are not here yet. `missing`: it has no description.
 * `invalid`: the description has mistakes.
 */
export const DESCRIPTION_STATUSES = ['no_repository', 'not_loaded', 'missing', 'invalid', 'found'] as const

/** The answer of GET /projects/:key/environment/description, from the default branch. */
export const ProjectEnvironmentSchema = z.object({
  status: z.enum(DESCRIPTION_STATUSES),
  branch: z.string().nullable(),
  /** On GitHub. */
  url: z.string().nullable(),
  description: EnvironmentDescriptionSchema.nullable(),
  problems: z.array(z.object({ line: z.int(), message: z.string() })),
  /** A description made from the files of the project, when it has none. */
  proposal: z.string().nullable(),
})
export type ProjectEnvironment = z.infer<typeof ProjectEnvironmentSchema>
