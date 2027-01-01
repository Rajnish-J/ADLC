import { z } from 'zod'
import { ContextSettingsSchema } from './codeContext.js'
import { CodeToAiSchema } from './codingAgent.js'
import { TestSettingsSchema } from './debug.js'
import { EnvironmentSettingsSchema } from './environments.js'
import { EVIDENCE_DAYS_MAX, EvidenceSettingsSchema, type EvidenceSettings } from './evidence.js'
import { UserSchema } from './identity.js'
import { ProjectRoleSchema } from './roles.js'
import { HarnessIdSchema } from './workflowSpec.js'

/** 2 to 10 uppercase letters or digits, starting with a letter, for example DEMO. */
export const PROJECT_KEY_PATTERN = /^[A-Z][A-Z0-9]{1,9}$/

export const ProjectSchema = z.object({
  id: z.uuid(),
  key: z.string().regex(PROJECT_KEY_PATTERN),
  name: z.string(),
  description: z.string(),
  settings: z.record(z.string(), z.unknown()),
  /** Null while the project is active. */
  archivedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
})
export type Project = z.infer<typeof ProjectSchema>

/** One project: the answer of GET, POST and PATCH on projects, and of archiving one. */
export const ProjectDetailsSchema = z.object({
  project: ProjectSchema,
  /** The caller's role in the project. Null for an org admin who is not a member. */
  role: ProjectRoleSchema.nullable(),
})
export type ProjectDetails = z.infer<typeof ProjectDetailsSchema>

/** The answer of GET /projects. */
export const ProjectListSchema = z.object({
  /** The active projects the caller may see, by name. */
  projects: z.array(ProjectDetailsSchema),
})
export type ProjectList = z.infer<typeof ProjectListSchema>

const projectName = z.string().trim().min(1).max(200)
const projectDescription = z.string().trim().max(10_000)

/** The body of POST /projects. */
export const CreateProjectInputSchema = z.strictObject({
  /** Made from the name when left out. Lowercase letters are turned into uppercase. */
  key: z.string().trim().toUpperCase().pipe(z.string().regex(PROJECT_KEY_PATTERN)).optional(),
  name: projectName,
  description: projectDescription.default(''),
})
export type CreateProjectInput = z.infer<typeof CreateProjectInputSchema>

/** How long a project's settings may be, written as JSON. */
export const PROJECT_SETTINGS_MAX_LENGTH = 16 * 1024

/** Whether settings are small enough to save, and hold no character the database refuses: a null or half a pair. */
export function areStorableSettings(settings: Record<string, unknown>): boolean {
  const json = JSON.stringify(settings)
  return json.length <= PROJECT_SETTINGS_MAX_LENGTH && !/\\u(0000|d[89a-f][0-9a-f]{2})/.test(json)
}

/** The setting `allowedHarnesses`: the only harnesses that runs of the project may use. Without any, all are allowed. */
export const AllowedHarnessesSchema = z.array(HarnessIdSchema).max(20)

/** The allowed harnesses in the settings of a project. Empty when all are allowed. */
export const allowedHarnessesOf = (settings: Record<string, unknown>): string[] =>
  AllowedHarnessesSchema.safeParse(settings.allowedHarnesses).data ?? []

const EVIDENCE_HINTS: Record<keyof EvidenceSettings, string> = {
  evidenceCapture: 'Pick basic or extended.',
  evidenceToAi: 'Say true or false.',
  evidenceDays: `Give a number of days from 1 to ${EVIDENCE_DAYS_MAX}.`,
}

/** The body of PATCH /projects/:key. Fields that are left out do not change. */
export const UpdateProjectInputSchema = z
  .strictObject({
    name: projectName.optional(),
    description: projectDescription.optional(),
    /** Each key replaces the saved one, and null removes it. Keys that are left out stay as they are. */
    settings: z
      .record(z.string(), z.unknown())
      .refine(areStorableSettings, { message: 'These settings are too large to save.' })
      .refine(
        ({ allowedHarnesses = null }) =>
          allowedHarnesses === null || AllowedHarnessesSchema.safeParse(allowedHarnesses).success,
        { path: ['allowedHarnesses'], message: 'Give up to 20 harnesses, such as claude-code.' },
      )
      .refine(({ codeToAi = null }) => codeToAi === null || CodeToAiSchema.safeParse(codeToAi).success, {
        path: ['codeToAi'],
        message: 'Say true or false.',
      })
      .superRefine((settings, context) => {
        for (const [name, schema] of Object.entries(EvidenceSettingsSchema.shape)) {
          const value = settings[name] ?? null
          if (value === null || schema.safeParse(value).success) continue
          context.addIssue({ code: 'custom', path: [name], message: EVIDENCE_HINTS[name as keyof EvidenceSettings] })
        }
        for (const issue of TestSettingsSchema.safeParse(settings.testing ?? {}).error?.issues ?? []) {
          context.addIssue({ code: 'custom', path: ['testing', ...issue.path], message: issue.message })
        }
        for (const issue of ContextSettingsSchema.safeParse(settings.context ?? {}).error?.issues ?? []) {
          context.addIssue({ code: 'custom', path: ['context', ...issue.path], message: issue.message })
        }
        for (const issue of EnvironmentSettingsSchema.safeParse(settings.environment ?? {}).error?.issues ?? []) {
          context.addIssue({ code: 'custom', path: ['environment', ...issue.path], message: issue.message })
        }
      })
      .optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), { message: 'Change something.' })
export type UpdateProjectInput = z.infer<typeof UpdateProjectInputSchema>

/** A user's membership of one project. */
export const MemberSchema = z.object({
  user: UserSchema,
  role: ProjectRoleSchema,
  /** When the user joined the project. */
  createdAt: z.iso.datetime(),
})
export type Member = z.infer<typeof MemberSchema>

/** The answer of GET /projects/:key/members. */
export const MemberListSchema = z.object({
  /** By name. */
  members: z.array(MemberSchema),
})
export type MemberList = z.infer<typeof MemberListSchema>

/** The body of POST /projects/:key/members. */
export const AddMemberInputSchema = z.strictObject({
  /** Of someone who already has an account in the organization. */
  email: z.string().trim().toLowerCase().pipe(z.email()),
  role: ProjectRoleSchema,
})
export type AddMemberInput = z.infer<typeof AddMemberInputSchema>

/** The body of PATCH /projects/:key/members/:userId. */
export const UpdateMemberInputSchema = z.strictObject({ role: ProjectRoleSchema })
export type UpdateMemberInput = z.infer<typeof UpdateMemberInputSchema>

/** A key to start from for a project with this name, for example "Payment Service" gives PS. It may be taken. */
export function suggestProjectKey(name: string): string {
  const words = name
    .normalize('NFKD')
    .replace(/[^A-Za-z0-9\s_-]/g, '')
    .split(/[\s_-]+/)
    .filter(Boolean)
  // A key starts with a letter, so the words before the first one that does are left out.
  const first = words.findIndex((word) => /^[A-Za-z]/.test(word))
  if (first < 0) return 'PRJ'
  const usable = words.slice(first)
  const key = usable.length > 1 ? usable.map((word) => word[0]).join('') : usable[0]!.slice(0, 6)
  return key.padEnd(2, 'X').slice(0, 10).toUpperCase()
}
