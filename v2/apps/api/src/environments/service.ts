// What VS Code reports about environments, and what a person sees of it: only what is on their own computers
// (ADR 0014). The names of variables are stored and never their values. VS Code takes secrets out before it sends
// anything, and what looks like one is taken out here once more.
import {
  checkPasses,
  type CheckItem,
  type EnvironmentCheck,
  type Me,
  type MyComputers,
  type ReportCheckInput,
  type ReportEnvironmentInput,
  type RunEnvironment,
  type StillRunningInput,
} from '@adlc/contracts'
import { redactSecrets } from '@adlc/core'
import { and, desc, eq, exists, gt, isNull, ne, notInArray, or, sql } from 'drizzle-orm'
import { loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { computers, environmentChecks, projects, runEnvironments, runs, runSteps } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { EventBus } from '../events/bus.js'
import type { Caller, ProjectRow } from '../projects/service.js'
import { announceRun } from '../runs/announce.js'
import { ownRun, required, type RunDeps } from '../runs/service.js'
import { presentComputer, seenComputer } from './computers.js'

const COMPUTERS_SHOWN = 20
const ENVIRONMENTS_SHOWN = 50
/** How long an environment is shown after it stopped. */
const STOPPED_SHOWN_DAYS = 7

const cleanItem = (item: CheckItem): CheckItem => ({
  ...item,
  name: redactSecrets(item.name) || '***',
  detail: item.detail && redactSecrets(item.detail),
  fix: item.fix && (redactSecrets(item.fix) || '***'),
})

export const presentCheck = (row: typeof environmentChecks.$inferSelect): EnvironmentCheck => ({
  id: row.id,
  computerId: row.computerId,
  runId: row.runId,
  folderName: row.folderName,
  passed: row.passed,
  items: row.items,
  checkedAt: row.checkedAt.toISOString(),
})

const presentEnvironment = (row: typeof runEnvironments.$inferSelect): RunEnvironment => ({
  id: row.id,
  computerId: row.computerId,
  runId: row.runId,
  folderName: row.folderName,
  isOwn: row.isOwn,
  status: row.status,
  services: row.services,
  sharesDatabase: row.sharesDatabase,
  startedAt: row.startedAt.toISOString(),
  stoppedAt: row.stoppedAt?.toISOString() ?? null,
})

/** Only the person whose computer it is hears of it. */
function announce(bus: EventBus, { me }: Caller, project: ProjectRow, action: string): void {
  const event = { type: 'environment.changed', projectKey: project.key, action, actorId: me.user.id } as const
  bus.publish({ orgId: project.orgId, projectId: project.id, userId: me.user.id, event })
}

/** Stores what a check found. With a run, the run hears of it, and goes on when it waited for it. */
export async function reportCheck(
  deps: RunDeps,
  caller: Caller,
  key: string,
  { computer, folderName, items, run: about }: ReportCheckInput,
): Promise<EnvironmentCheck> {
  const { db, bus } = deps
  const userId = caller.me.user.id
  const own = about ? await ownRun(db, caller.me, key, about.id) : null
  // The orchestrator looks at it too. But a check that is stored already could still let the run go on.
  if (own && own.run.clientId !== about!.clientId) {
    throw new HttpError(409, 'other_window', 'This run is for another VS Code window.')
  }
  if (own) required(deps)
  const { project } = own?.access ?? (await loadProjectAccess(db, caller.me, key))
  const row = await db.transaction(async (tx) => {
    const computerId = await seenComputer(tx, userId, computer)
    // Without a run, only the latest says anything.
    if (!own) {
      await tx
        .delete(environmentChecks)
        .where(
          and(
            eq(environmentChecks.projectId, project.id),
            eq(environmentChecks.computerId, computerId),
            isNull(environmentChecks.runId),
          ),
        )
    }
    const clean = items.map(cleanItem)
    const [stored] = await tx
      .insert(environmentChecks)
      .values({
        projectId: project.id,
        computerId,
        runId: own?.run.id ?? null,
        folderName,
        passed: checkPasses(clean),
        items: clean,
      })
      .returning()
    return stored!
  })
  announce(bus, caller, project, 'checked')
  if (own) {
    await required(deps).environmentChecked(userId, own.run.id, { clientId: about!.clientId, checkId: row.id })
    announceRun(bus, project, own.run.id, 'environment_checked', userId)
  }
  return presentCheck(row)
}

/** Stores how an environment is now. Sent again, it changes nothing. */
export async function reportEnvironment(
  { db, bus }: { db: Db; bus: EventBus },
  caller: Caller,
  key: string,
  id: string,
  { computer, runId, startedAt, ...input }: ReportEnvironmentInput,
): Promise<RunEnvironment> {
  const { project } = runId
    ? (await ownRun(db, caller.me, key, runId)).access
    : await loadProjectAccess(db, caller.me, key)
  const row = await db.transaction(async (tx) => {
    const computerId = await seenComputer(tx, caller.me.user.id, computer)
    const values = { ...input, runId, stoppedAt: input.status === 'stopped' ? sql`now()` : null }
    const [stored] = await tx
      .insert(runEnvironments)
      .values({ id, projectId: project.id, computerId, startedAt: new Date(startedAt), ...values })
      .onConflictDoUpdate({
        target: runEnvironments.id,
        set: {
          ...values,
          stoppedAt: input.status === 'stopped' ? sql`coalesce(${runEnvironments.stoppedAt}, now())` : null,
        },
        // The id of an environment on another computer, or of another project, gives nothing away.
        setWhere: and(eq(runEnvironments.computerId, computerId), eq(runEnvironments.projectId, project.id))!,
      })
      .returning()
    if (!stored) throw notFound('There is no such environment.')
    return stored
  })
  announce(bus, caller, project, row.status)
  return presentEnvironment(row)
}

/** Marks what is gone from a computer as stopped, for example after it was switched off. */
export async function reportStillRunning(
  { db, bus }: { db: Db; bus: EventBus },
  caller: Caller,
  { computer, ids }: StillRunningInput,
): Promise<void> {
  const changed = await db.transaction(async (tx) => {
    const computerId = await seenComputer(tx, caller.me.user.id, computer)
    const gone = await tx
      .update(runEnvironments)
      .set({ status: 'stopped', stoppedAt: sql`now()` })
      .where(
        and(
          eq(runEnvironments.computerId, computerId),
          ne(runEnvironments.status, 'stopped'),
          ids.length > 0 ? notInArray(runEnvironments.id, ids) : undefined,
        ),
      )
      .returning({ projectId: runEnvironments.projectId })
    const projectIds = [...new Set(gone.map(({ projectId }) => projectId))]
    return Promise.all(projectIds.map((id) => tx.select().from(projects).where(eq(projects.id, id))))
  })
  for (const [project] of changed) if (project) announce(bus, caller, project, 'stopped')
}

/** The computers of the caller, the last check of the project on each, and what runs there. */
export async function getMyComputers(db: Db, me: Me, key: string): Promise<MyComputers> {
  const { project } = await loadProjectAccess(db, me, key)
  const mine = eq(computers.userId, me.user.id)
  const [known, checks, environments] = await Promise.all([
    db.select().from(computers).where(mine).orderBy(desc(computers.lastSeenAt)).limit(COMPUTERS_SHOWN),
    db
      .selectDistinctOn([environmentChecks.computerId], { check: environmentChecks })
      .from(environmentChecks)
      .innerJoin(computers, eq(computers.id, environmentChecks.computerId))
      .where(and(mine, eq(environmentChecks.projectId, project.id)))
      .orderBy(environmentChecks.computerId, desc(environmentChecks.checkedAt)),
    db
      .select({ environment: runEnvironments })
      .from(runEnvironments)
      .innerJoin(computers, eq(computers.id, runEnvironments.computerId))
      .where(
        and(
          mine,
          eq(runEnvironments.projectId, project.id),
          or(
            ne(runEnvironments.status, 'stopped'),
            gt(runEnvironments.stoppedAt, sql`now() - make_interval(days => ${STOPPED_SHOWN_DAYS})`),
          ),
        ),
      )
      .orderBy(desc(runEnvironments.startedAt))
      .limit(ENVIRONMENTS_SHOWN),
  ])
  const last = new Map(checks.map(({ check }) => [check.computerId, presentCheck(check)]))
  return {
    computers: known.map((row) => ({ ...presentComputer(row), lastCheck: last.get(row.id) ?? null })),
    environments: environments.map(({ environment }) => presentEnvironment(environment)),
  }
}

/** What a run waits for at its start. Only the person who started it sees what the check found. */
export async function environmentWaitOf(
  db: Db,
  me: Me,
  run: Pick<typeof runs.$inferSelect, 'id' | 'status' | 'environmentCheck' | 'userId'>,
): Promise<{ check: EnvironmentCheck | null } | null> {
  if (!run.environmentCheck || run.status !== 'running') return null
  const passed = db
    .select({ id: environmentChecks.id })
    .from(environmentChecks)
    .where(and(eq(environmentChecks.runId, run.id), environmentChecks.passed))
  // The steps of an earlier run are there while it waits.
  const begun = db
    .select({ id: runSteps.stepId })
    .from(runSteps)
    .where(and(eq(runSteps.runId, run.id), isNull(runSteps.takenFromRunId)))
  const [found] = await db
    .select({ isOver: sql<boolean>`${exists(passed)} or ${exists(begun)}` })
    .from(runs)
    .where(eq(runs.id, run.id))
  if (!found || found.isOver) return null
  if (run.userId !== me.user.id) return { check: null }
  const [check] = await db
    .select({ check: environmentChecks })
    .from(environmentChecks)
    .innerJoin(computers, eq(computers.id, environmentChecks.computerId))
    .where(and(eq(environmentChecks.runId, run.id), eq(computers.userId, me.user.id)))
    .orderBy(desc(environmentChecks.checkedAt))
    .limit(1)
  return { check: check ? presentCheck(check.check) : null }
}
