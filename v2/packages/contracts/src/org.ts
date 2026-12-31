// The organization: its directory of people, and the settings only an org admin may see and change.
import { z } from 'zod'
import { OrganizationSchema, UserSchema } from './identity.js'
import { areStorableSettings } from './projects.js'
import { OrgRoleSchema } from './roles.js'

/** The answer of GET /org/members, for member pickers. */
export const OrgMembersSchema = z.object({
  /** Everyone in the caller's organization, by display name. Deleted accounts are left out. */
  users: z.array(UserSchema),
})
export type OrgMembers = z.infer<typeof OrgMembersSchema>

/** Mail providers where anyone can get an address. Allowing one would let anyone sign up. */
export const PUBLIC_EMAIL_DOMAINS: readonly string[] = [
  'aol.com',
  'gmail.com',
  'gmx.com',
  'gmx.de',
  'googlemail.com',
  'hotmail.com',
  'icloud.com',
  'live.com',
  'mac.com',
  'mail.com',
  'me.com',
  'msn.com',
  'outlook.com',
  'proton.me',
  'protonmail.com',
  'yahoo.com',
  'yandex.com',
  'zoho.com',
]

/** A host name of two or more parts, in lowercase. Its last part is not a number. */
const EMAIL_DOMAIN_PATTERN = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?![0-9]+$)[a-z0-9-]{0,61}[a-z0-9]$/

export const EmailDomainSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.string().max(253).regex(EMAIL_DOMAIN_PATTERN, 'Give a domain such as example.com.'))

/** The answer of GET /org/settings and PATCH /org/settings. */
export const OrgSettingsSchema = z.object({
  organization: OrganizationSchema,
  /** People whose verified email is at one of these domains may sign up. Sorted. */
  emailDomains: z.array(z.string()),
})
export type OrgSettings = z.infer<typeof OrgSettingsSchema>

/** The body of PATCH /org/settings. Fields that are left out do not change. */
export const UpdateOrgSettingsInputSchema = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(200)
      .refine((name) => areStorableSettings({ name }), { message: 'Remove the unreadable characters.' })
      .optional(),
    /** Replaces the whole list. A public mail provider cannot be added. */
    emailDomains: z
      .array(EmailDomainSchema)
      .max(50)
      .overwrite((domains) => [...new Set(domains)].sort())
      .optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), { message: 'Change something.' })
export type UpdateOrgSettingsInput = z.infer<typeof UpdateOrgSettingsInputSchema>

/** The body of PATCH /org/members/:userId. */
export const UpdateOrgMemberInputSchema = z.strictObject({ orgRole: OrgRoleSchema })
export type UpdateOrgMemberInput = z.infer<typeof UpdateOrgMemberInputSchema>
