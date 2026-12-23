import { z } from 'zod'
import { UserSchema } from './identity.js'
import { ProjectRoleSchema } from './roles.js'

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

/** The answer of GET and PATCH /projects/:key. */
export const ProjectDetailsSchema = z.object({
  project: ProjectSchema,
  /** The caller's role in the project. Null for an org admin who is not a member. */
  role: ProjectRoleSchema.nullable(),
})
export type ProjectDetails = z.infer<typeof ProjectDetailsSchema>

/** The body of PATCH /projects/:key. Fields that are left out do not change. */
export const UpdateProjectInputSchema = z
  .strictObject({
    name: z.string().trim().min(1).max(200).optional(),
    description: z.string().trim().max(10_000).optional(),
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
