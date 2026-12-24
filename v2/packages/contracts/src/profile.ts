// The signed-in person's own account: what GET /me answers and what they may change about themselves.
import { z } from 'zod'
import { MeSchema, UserSchema } from './identity.js'
import { areStorableSettings } from './projects.js'
import { PERMISSIONS, type Permission } from './rbac.js'

/** The answer of GET /me and PATCH /me. */
export const MyProfileSchema = MeSchema.extend({
  /** What the person may do outside a project. Project permissions depend on their role in each project. */
  capabilities: z.array(z.enum(PERMISSIONS as [Permission, ...Permission[]])),
  /** Whatever the clients saved for this person. */
  preferences: z.record(z.string(), z.unknown()),
})
export type MyProfile = z.infer<typeof MyProfileSchema>

/** The body of PATCH /me. Fields that are left out do not change. */
export const UpdateMyProfileInputSchema = z
  .strictObject({
    displayName: UserSchema.shape.displayName
      .trim()
      .min(1)
      .max(200)
      .refine((displayName) => areStorableSettings({ displayName }), { message: 'Remove the unreadable characters.' })
      .optional(),
    /** Each key replaces the saved one, and null removes it. Keys that are left out stay as they are. */
    preferences: z
      .record(z.string(), z.unknown())
      .refine(areStorableSettings, { message: 'These preferences are too large to save.' })
      .optional(),
  })
  .refine((input) => Object.values(input).some((value) => value !== undefined), { message: 'Change something.' })
export type UpdateMyProfileInput = z.infer<typeof UpdateMyProfileInputSchema>
