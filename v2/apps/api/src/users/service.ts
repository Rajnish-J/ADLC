// The signed-in person's own account. It needs no permission, because it only touches the caller's own row (ADR 0010).
import { isDeepStrictEqual } from 'node:util'
import {
  actorFor,
  areStorableSettings,
  can,
  PERMISSIONS,
  type Me,
  type MyProfile,
  type UpdateMyProfileInput,
} from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { clientOf, recordAudit } from '../audit/record.js'
import type { Db } from '../db/client.js'
import { users } from '../db/schema.js'
import { HttpError } from '../errors.js'
import type { Caller } from '../projects/service.js'

const toProfile = (me: Me, preferences: Record<string, unknown>): MyProfile => ({
  ...me,
  capabilities: PERMISSIONS.filter((permission) => can(actorFor(me.user), permission)),
  preferences,
})

export async function getMyProfile(db: Db, me: Me): Promise<MyProfile> {
  const [row] = await db.select({ preferences: users.preferences }).from(users).where(eq(users.id, me.user.id))
  return toProfile(me, row!.preferences)
}

/** The saved preferences with a change applied: each key sent replaces the saved one, and null removes it. */
function mergePreferences(current: Record<string, unknown>, change: Record<string, unknown>) {
  const merged = Object.fromEntries(Object.entries({ ...current, ...change }).filter(([, value]) => value !== null))
  if (!areStorableSettings(merged)) {
    throw new HttpError(400, 'invalid_request', 'These preferences are too large to save.')
  }
  return merged
}

export async function updateMyProfile(db: Db, caller: Caller, input: UpdateMyProfileInput): Promise<MyProfile> {
  const { me, ...origin } = caller
  return db.transaction(async (tx) => {
    // Locked, so that two changes of the preferences happen one after the other and neither is lost.
    const [current] = await tx.select().from(users).where(eq(users.id, me.user.id)).for('no key update')
    const next = {
      displayName: input.displayName ?? current!.displayName,
      preferences: input.preferences ? mergePreferences(current!.preferences, input.preferences) : current!.preferences,
    }
    const fields = (['displayName', 'preferences'] as const).filter(
      (field) => !isDeepStrictEqual(current![field], next[field]),
    )
    if (fields.length > 0) {
      await tx.update(users).set(next).where(eq(users.id, me.user.id))
      // Audit entries can never be deleted, so they name what changed and leave out the values.
      await recordAudit(tx, {
        orgId: me.organization.id,
        actorId: me.user.id,
        action: 'user.profile_updated',
        targetType: 'user',
        targetId: me.user.id,
        after: { fields, authMethod: origin.authMethod },
        client: clientOf(origin),
      })
    }
    return toProfile({ ...me, user: { ...me.user, displayName: next.displayName } }, next.preferences)
  })
}
