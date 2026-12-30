// Whether runs wait for the check of the environment, and how services may be started. Commands run on the computers of
// developers, so owners and leads change this.
import { isDeepStrictEqual } from 'node:util'
import { areStorableSettings, environmentSettingsOf, type EnvironmentSettings, type Me } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projects } from '../db/schema.js'
import { HttpError } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { announce, auditEntry, lockProject, type Caller } from '../projects/service.js'

export async function getEnvironmentSettings(db: Db, me: Me, key: string): Promise<EnvironmentSettings> {
  const { project } = await loadProjectAccess(db, me, key)
  return environmentSettingsOf(project.settings)
}

export async function updateEnvironmentSettings(
  { db, bus }: { db: Db; bus: EventBus },
  caller: Caller,
  key: string,
  environment: EnvironmentSettings,
): Promise<EnvironmentSettings> {
  const changed = await db.transaction(async (tx) => {
    const { project, actor } = await lockProject(tx, caller.me, key, 'environment.configure')
    assertCan(actor, 'environment.configure')
    const before = environmentSettingsOf(project.settings)
    if (isDeepStrictEqual(before, environment)) return null
    const settings = { ...project.settings, environment }
    if (!areStorableSettings(settings)) {
      throw new HttpError(400, 'invalid_request', 'These settings are too large to save.')
    }
    await tx.update(projects).set({ settings }).where(eq(projects.id, project.id))
    const target = { action: 'project.environment_settings_changed', targetType: 'project', targetId: project.id }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before, after: environment }))
    return project
  })
  if (changed) announce(bus, caller, changed, 'updated')
  return environment
}
