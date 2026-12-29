// Debug sessions. The gateway reads them from the database, checks who may do what, and asks the orchestrator to change
// them. A diagnosis quotes output and logs, so only people who may read those get it (ADR 0011).
import {
  can,
  DebugSessionSchema,
  EvidenceContentSchema,
  storyKey,
  type CloseDebugSessionInput,
  type DebugSessionDetail,
  type DebugSessionList,
  type DebugSessionListQuery,
  type DebugSessionSummary,
  type EvidenceDetail,
  type Me,
  type RateDiagnosisInput,
  type StartDebugSessionInput,
} from '@adlc/contracts'
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import {
  debugSessions,
  diagnoses,
  runArtifacts,
  runEvents,
  runs,
  stories,
  testResults,
  testRuns,
} from '../db/schema.js'
import { notFound } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { findRun, required, type RunDeps } from '../runs/service.js'
import { announceDebug } from './announce.js'
import { toDiagnosis, toSession, toTestCase, toTestRun } from './present.js'

const FAILURES_MAX = 100

/** Sessions with what they belong to. Runs of other projects are never in it. */
const sessionsOf = (db: Db) =>
  db
    .select({
      session: debugSessions,
      run: { workflowName: runs.workflowName, status: runs.status, userId: runs.userId },
      story: { number: stories.number, title: stories.title },
      testRun: testRuns,
    })
    .from(debugSessions)
    .innerJoin(runs, eq(runs.id, debugSessions.runId))
    .leftJoin(stories, eq(stories.id, runs.storyId))
    .leftJoin(testRuns, eq(testRuns.id, debugSessions.testRunId))
type Found = Awaited<ReturnType<typeof sessionsOf>>[number]

const canReadOutput = ({ actor }: ProjectAccess) => can(actor, 'evidence.read')

async function summariesOf(db: Db, access: ProjectAccess, found: Found[]): Promise<DebugSessionSummary[]> {
  if (found.length === 0) return []
  const ids = found.map(({ session }) => session.id)
  const testRunIds = found.flatMap(({ testRun }) => (testRun ? [testRun.id] : []))
  const [latest, failures] = await Promise.all([
    canReadOutput(access)
      ? db
          .selectDistinctOn([diagnoses.sessionId], { sessionId: diagnoses.sessionId, causes: diagnoses.causes })
          .from(diagnoses)
          .where(inArray(diagnoses.sessionId, ids))
          .orderBy(diagnoses.sessionId, desc(diagnoses.version))
      : [],
    testRunIds.length > 0
      ? db
          .selectDistinctOn([testResults.testRunId], {
            testRunId: testResults.testRunId,
            name: testResults.name,
            file: testResults.file,
          })
          .from(testResults)
          .where(and(inArray(testResults.testRunId, testRunIds), eq(testResults.status, 'failed')))
          .orderBy(testResults.testRunId, asc(testResults.seq))
      : [],
  ])
  return found.map(({ session, run, story, testRun }) => {
    const cause = latest.find(({ sessionId }) => sessionId === session.id)?.causes[0]
    const failure = failures.find(({ testRunId }) => testRunId === testRun?.id)
    return {
      session: toSession(session),
      run: { workflowName: run.workflowName, status: run.status },
      story: story && { key: storyKey(access.project.key, story.number), title: story.title },
      testRun: testRun && toTestRun(testRun),
      failure: failure ? { name: failure.name, file: failure.file } : null,
      cause: cause ? { title: cause.title, confidence: cause.confidence } : null,
    }
  })
}

export async function listSessions(
  db: Db,
  me: Me,
  key: string,
  query: DebugSessionListQuery,
): Promise<DebugSessionList> {
  const access = await loadProjectAccess(db, me, key)
  const { runId, status, limit, before } = query
  // Compared in the database, which keeps more of a time than JavaScript does.
  const older = before
    ? sql`(${debugSessions.createdAt}, ${debugSessions.id}) < (
        select s.created_at, s.id from debug_sessions s join runs r on r.id = s.run_id
        where s.id = ${before} and r.project_id = ${access.project.id})`
    : undefined
  const rows = await sessionsOf(db)
    .where(
      and(
        eq(runs.projectId, access.project.id),
        runId ? eq(debugSessions.runId, runId) : undefined,
        status ? eq(debugSessions.status, status) : undefined,
        older,
      ),
    )
    .orderBy(desc(debugSessions.createdAt), desc(debugSessions.id))
    // One more than asked for tells whether there is an older page.
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  return {
    sessions: await summariesOf(db, access, page),
    nextCursor: rows.length > limit ? page.at(-1)!.session.id : null,
  }
}

async function findSession(db: Db, { project }: ProjectAccess, sessionId: string): Promise<Found> {
  // Anything but a uuid would make the database fail.
  const id = DebugSessionSchema.shape.id.safeParse(sessionId)
  const [found] = id.success
    ? await sessionsOf(db).where(and(eq(debugSessions.id, id.data), eq(runs.projectId, project.id)))
    : []
  if (!found) throw notFound('There is no such debug session.')
  return found
}

export async function getSession(db: Db, me: Me, key: string, sessionId: string): Promise<DebugSessionDetail> {
  const access = await loadProjectAccess(db, me, key)
  const found = await findSession(db, access, sessionId)
  const mayRead = canReadOutput(access)
  const { session, run, testRun } = found
  const [[summary], failures, made] = await Promise.all([
    summariesOf(db, access, [found]),
    testRun
      ? db
          .select()
          .from(testResults)
          .where(and(eq(testResults.testRunId, testRun.id), eq(testResults.status, 'failed')))
          .orderBy(asc(testResults.seq))
          .limit(FAILURES_MAX)
      : [],
    mayRead
      ? db.select().from(diagnoses).where(eq(diagnoses.sessionId, session.id)).orderBy(desc(diagnoses.version))
      : [],
  ])
  return {
    ...summary!,
    failures: failures.map((row) => toTestCase(row, mayRead)),
    diagnoses: made.map(toDiagnosis),
    canReadOutput: mayRead,
    canWork: can(access.actor, 'debug.run', { ownerId: run.userId }),
  }
}

/** One piece of evidence of a diagnosis in full. */
export async function getEvidence(
  db: Db,
  me: Me,
  key: string,
  sessionId: string,
  number: string,
  diagnosisId?: string,
): Promise<EvidenceDetail> {
  const access = await loadProjectAccess(db, me, key)
  const { session } = await findSession(db, access, sessionId)
  assertCan(access.actor, 'evidence.read')
  const [diagnosis] = await db
    .select({ timeline: diagnoses.timeline })
    .from(diagnoses)
    .where(and(eq(diagnoses.sessionId, session.id), diagnosisId ? eq(diagnoses.id, diagnosisId) : undefined))
    .orderBy(desc(diagnoses.version))
    .limit(1)
  const evidence = diagnosis?.timeline.find((piece) => String(piece.number) === number)
  if (!evidence) throw notFound('There is no such evidence.')
  const nothing = { evidence, content: null, kind: null, status: null, truncated: false }
  if (evidence.seq === null) return nothing
  const [found] = await db
    .select({ data: runEvents.data, artifact: runArtifacts })
    .from(runEvents)
    .leftJoin(runArtifacts, and(eq(runArtifacts.runId, runEvents.runId), eq(runArtifacts.seq, runEvents.seq)))
    .where(and(eq(runEvents.runId, session.runId), eq(runEvents.seq, evidence.seq)))
  const about = EvidenceContentSchema.safeParse(found?.data.content).data
  if (!about) return nothing
  const { status, kind, truncated } = about
  return { evidence, content: found?.artifact?.content ?? null, kind, status, truncated }
}

/** What a person changes about a session: they may, when they may work on its run. */
async function workOn(deps: RunDeps, caller: Caller, key: string, sessionId: string) {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  const { session, run } = await findSession(deps.db, access, sessionId)
  assertCan(access.actor, 'debug.run', { ownerId: run.userId })
  return { access, session }
}

export async function startSession(
  deps: RunDeps,
  caller: Caller,
  key: string,
  { runId, stepId, testRunId, trigger }: StartDebugSessionInput,
): Promise<DebugSessionDetail> {
  const access = await loadProjectAccess(deps.db, caller.me, key)
  const run = await findRun(deps.db, access, runId)
  assertCan(access.actor, 'debug.run', { ownerId: run.userId })
  const userId = caller.me.user.id
  const body = { trigger, stepId: stepId ?? null, testRunId: testRunId ?? null }
  const id = await required(deps).openDebugSession(userId, run.id, body)
  announceDebug(deps.bus, access.project, { id, runId: run.id }, 'opened', userId)
  return getSession(deps.db, caller.me, key, id)
}

export async function changeSession(
  deps: RunDeps,
  caller: Caller,
  key: string,
  sessionId: string,
  change:
    | { action: 'diagnose' }
    | { action: 'rating'; input: RateDiagnosisInput }
    | { action: 'close'; input: CloseDebugSessionInput },
): Promise<DebugSessionDetail> {
  const { access, session } = await workOn(deps, caller, key, sessionId)
  const userId = caller.me.user.id
  const body = 'input' in change ? change.input : {}
  await required(deps).debugAction(userId, session.id, change.action, body)
  const did = change.action === 'close' ? change.input.status : change.action === 'rating' ? 'rated' : 'reopened'
  announceDebug(deps.bus, access.project, session, did, userId)
  return getSession(deps.db, caller.me, key, session.id)
}
