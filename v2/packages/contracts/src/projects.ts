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

/** A user's membership of one project. */
export const MemberSchema = z.object({
  user: UserSchema,
  role: ProjectRoleSchema,
  /** When the user joined the project. */
  createdAt: z.iso.datetime(),
})
export type Member = z.infer<typeof MemberSchema>
