import { z } from 'zod'
import { OrgRoleSchema } from './roles.js'

export const OrganizationSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  slug: z.string(),
})
export type Organization = z.infer<typeof OrganizationSchema>

export const UserSchema = z.object({
  id: z.uuid(),
  /** Always lowercase, as in the database. */
  email: z.email().lowercase(),
  displayName: z.string(),
  avatarUrl: z.url({ protocol: /^https?$/ }).nullable(),
  orgRole: OrgRoleSchema,
})
export type User = z.infer<typeof UserSchema>

/** The signed-in user and their organization. */
export const MeSchema = z.object({
  user: UserSchema,
  organization: OrganizationSchema,
})
export type Me = z.infer<typeof MeSchema>
