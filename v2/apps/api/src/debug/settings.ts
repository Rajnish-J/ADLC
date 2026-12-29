// How a project tests itself. Commands run on the computers of developers, so owners and leads change them, and each
// developer is asked before a command runs for the first time.
import { isDeepStrictEqual } from 'node:util'
import { areStorableSettings, testSettingsOf, type Me, type TestSettings } from '@adlc/contracts'
import { eq } from 'drizzle-orm'
import { recordAudit } from '../audit/record.js'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { projects } from '../db/schema.js'
import { HttpError } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import { announce, auditEntry, lockProject, type Caller } from '../projects/service.js'

export async function getTestSettings(db: Db, me: Me, key: string): Promise<TestSettings> {
  const { project } = await loadProjectAccess(db, me, key)
  return testSettingsOf(project.settings)
}

/** For the audit log, which is kept for good. A command can hold a secret, so only its name goes in. */
const factsOf = ({ commands, server, logFiles, healthUrl }: TestSettings) => ({
  commands: commands.map(({ name }) => name),
  hasServer: server !== null,
  logFiles: logFiles.length,
  hasHealthUrl: healthUrl !== null,
})

export async function updateTestSettings(
  db: Db,
  bus: EventBus,
  caller: Caller,
  key: string,
  testing: TestSettings,
): Promise<TestSettings> {
  const changed = await db.transaction(async (tx) => {
    const { project, actor } = await lockProject(tx, caller.me, key, 'debug.configure')
    assertCan(actor, 'debug.configure')
    const before = testSettingsOf(project.settings)
    if (isDeepStrictEqual(before, testing)) return null
    const settings = { ...project.settings, testing }
    if (!areStorableSettings(settings)) {
      throw new HttpError(400, 'invalid_request', 'These settings are too large to save.')
    }
    await tx.update(projects).set({ settings }).where(eq(projects.id, project.id))
    const target = { action: 'project.test_settings_changed', targetType: 'project', targetId: project.id }
    await recordAudit(tx, auditEntry(caller, project, { ...target, before: factsOf(before), after: factsOf(testing) }))
    return project
  })
  if (changed) announce(bus, caller, changed, 'updated')
  return testing
}
