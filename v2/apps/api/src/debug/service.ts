// Debug sessions. The gateway reads them from the database, checks who may do what, and asks the orchestrator to change
// them. A diagnosis quotes output and logs, so only people who may read those get it (ADR 0011).
import {
  can,
  DebugSessionSchema,
  EvidenceContentSchema,
  evidenceSettingsOf,
  storyKey,
  type CloseDebugSessionInput,
  type DebugSessionDetail,
  type DebugSessionList,
  type DebugSessionListQuery,
  type DebugSessionSummary,
  type EvidenceDetail,
  type FlakyTestList,
  type Me,
  type RateDiagnosisInput,
  type SeenBefore,
  type SimilarFailures,
  type StartDebugSessionInput,
} from '@adlc/contracts'
import { and, asc, desc, eq, exists, inArray, ne, sql } from 'drizzle-orm'
import type { AiClient } from '../ai/client.js'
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
import { searchLearned, type MemorySearchOptions } from '../memory/search.js'
import { proposeLearned, type EmbedOptions } from '../memory/service.js'
import type { Caller } from '../projects/service.js'
import { findRun, required, type RunDeps } from '../runs/service.js'
import { announceDebug } from './announce.js'
import { flakyAmong, flakyTestsOf } from './flaky.js'
import { learnedFrom } from './learn.js'
import { toDiagnosis, toSession, toTestCase, toTestRun } from './present.js'

export interface DebugDeps extends RunDeps {
  /** Finds failures with a like meaning. Null without an AI provider. */
  ai: AiClient | null
}

export interface LearnOptions extends EmbedOptions {
  /** Called when what was learned could not be proposed, for the log. */
  onLearnFailure?: (error: unknown) => void
}

const FAILURES_MAX = 100
const SEEN_BEFORE_MAX = 5

/** Sessions with what they belong to. Runs of other projects are never in it. */
const sessionsOf = (db: Db) =>
  db
    .select({
      session: debugSessions,
      run: { workflowName: runs.workflowName, status: runs.status, userId: runs.userId },
      purpose: runs.purpose,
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
      run,
      story: story && { key: storyKey(access.project.key, story.number), ...story },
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
  const { runId, status, story, mine, limit, before } = query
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
        eq(runs.purpose, 'work'),
        runId ? eq(debugSessions.runId, runId) : undefined,
        status ? eq(debugSessions.status, status) : undefined,
        story ? eq(stories.number, story) : undefined,
        mine ? eq(runs.userId, me.user.id) : undefined,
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

async function findSession(db: Db, { project, actor }: ProjectAccess, sessionId: string): Promise<Found> {
  // Anything but a uuid would make the database fail.
  const id = DebugSessionSchema.shape.id.safeParse(sessionId)
  const [found] = id.success
    ? await sessionsOf(db).where(
        and(
          eq(debugSessions.id, id.data),
          eq(runs.projectId, project.id),
          can(actor, 'quality.view') ? undefined : eq(runs.purpose, 'work'),
        ),
      )
    : []
  if (!found) throw notFound('There is no such debug session.')
  return found
}

/**
 * The sessions of other runs in which a test failed in the same way. None for a try of a benchmark: its agent can read them,
 * and one of them can be how its task was solved.
 */
async function seenBefore(db: Db, { project }: ProjectAccess, { session, purpose }: Found, signatures: string[]) {
  if (signatures.length === 0 || purpose === 'benchmark') return []
  const same = db
    .select({ one: sql`1` })
    .from(testResults)
    .where(
      and(
        eq(testResults.testRunId, debugSessions.testRunId),
        eq(testResults.status, 'failed'),
        inArray(testResults.signature, signatures),
      ),
    )
  const rows = await sessionsOf(db)
    .where(
      and(
        eq(runs.projectId, project.id),
        eq(runs.purpose, 'work'),
        ne(debugSessions.runId, session.runId),
        exists(same),
      ),
    )
    .orderBy(desc(sql`${debugSessions.status} = 'resolved'`), desc(debugSessions.createdAt), desc(debugSessions.id))
    .limit(SEEN_BEFORE_MAX)
  return rows.map(({ session, run, story }): SeenBefore => {
    const { status, resolution, createdAt, closedAt } = toSession(session)
    return {
      sessionId: session.id,
      status,
      resolution,
      workflowName: run.workflowName,
      story: story && { key: storyKey(project.key, story.number), title: story.title },
      createdAt,
      closedAt,
    }
  })
}

const signaturesOf = (failures: { signature: string | null }[]) => [
  ...new Set(failures.flatMap(({ signature }) => (signature ? [signature] : []))),
]

const failuresOf = (db: Db, testRunId: string) =>
  db
    .select()
    .from(testResults)
    .where(and(eq(testResults.testRunId, testRunId), eq(testResults.status, 'failed')))
    .orderBy(asc(testResults.seq))
    .limit(FAILURES_MAX)

export async function getSession(db: Db, me: Me, key: string, sessionId: string): Promise<DebugSessionDetail> {
  const access = await loadProjectAccess(db, me, key)
  const found = await findSession(db, access, sessionId)
  const mayRead = canReadOutput(access)
  const { session, run, testRun } = found
  const [[summary], failures, made] = await Promise.all([
    summariesOf(db, access, [found]),
    testRun ? failuresOf(db, testRun.id) : [],
    mayRead ? diagnosesOf(db, session.id) : [],
  ])
  const [before, flaky] = await Promise.all([
    seenBefore(db, access, found, signaturesOf(failures)),
    testRun ? flakyAmong(db, access.project.id, testRun.runner, failures) : [],
  ])
  return {
    ...summary!,
    seenBefore: before,
    flaky,
    failures: failures.map((row) => toTestCase(row, mayRead)),
    diagnoses: made.map(toDiagnosis),
    canReadOutput: mayRead,
    canWork: can(access.actor, 'debug.run', { ownerId: run.userId }),
  }
}

/**
 * What was learned from failures with a like meaning. The failure goes to the AI provider for that, so only when the
 * project allows it. The same failure is in the session itself, and needs none.
 */
export async function similarFailures(
  { db, ai }: Pick<DebugDeps, 'db' | 'ai'>,
  me: Me,
  key: string,
  sessionId: string,
  options?: MemorySearchOptions,
): Promise<SimilarFailures> {
  const access = await loadProjectAccess(db, me, key)
  const found = await findSession(db, access, sessionId)
  assertCan(access.actor, 'evidence.read')
  const nothing = { isSearched: false, items: [] }
  const { project } = access
  if (found.purpose === 'benchmark') return nothing
  if (!evidenceSettingsOf(project.settings).evidenceToAi || !ai?.embeddingsAvailable || !found.testRun) return nothing
  const failures = await failuresOf(db, found.testRun.id)
  const [failure] = failures
  if (!failure) return nothing
  const [diagnosis] = await diagnosesOf(db, found.session.id).limit(1)
  const text = [failure.name, failure.file, failure.error, diagnosis?.causes[0]?.title].filter(Boolean).join('\n')
  const rows = await searchLearned(db, ai, project.id, text, options)
  if (!rows) return nothing
  const same = signaturesOf(failures)
  const items = rows.filter(({ sourceRef }) => !sourceRef || !same.includes(sourceRef)).slice(0, SEEN_BEFORE_MAX)
  if (items.length === 0) return { isSearched: true, items: [] }
  const [ofStories, solved] = await Promise.all([
    db
      .select({ id: stories.id, number: stories.number, title: stories.title })
      .from(stories)
      .where(inArray(stories.id, idsOf(items.map(({ storyId }) => storyId)))),
    db
      .select({ id: debugSessions.id, runId: debugSessions.runId })
      .from(debugSessions)
      .where(
        and(eq(debugSessions.status, 'resolved'), inArray(debugSessions.runId, idsOf(items.map(({ runId }) => runId)))),
      )
      .orderBy(desc(debugSessions.closedAt)),
  ])
  return {
    isSearched: true,
    items: items.map(({ id, title, content, status, storyId, runId }) => {
      const story = ofStories.find((one) => one.id === storyId)
      return {
        memoryId: id,
        title,
        content,
        isAccepted: status === 'accepted',
        story: story ? { key: storyKey(project.key, story.number), title: story.title } : null,
        sessionId: solved.find((one) => one.runId === runId)?.id ?? null,
      }
    }),
  }
}

const idsOf = (ids: (string | null)[]) => ids.filter((id) => id !== null)

const diagnosesOf = (db: Db, sessionId: string) =>
  db.select().from(diagnoses).where(eq(diagnoses.sessionId, sessionId)).orderBy(desc(diagnoses.version)).$dynamic()

export async function listFlakyTests(db: Db, me: Me, key: string): Promise<FlakyTestList> {
  const { project } = await loadProjectAccess(db, me, key)
  return { tests: await flakyTestsOf(db, project.id) }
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

const closing = ({ remember, ...input }: CloseDebugSessionInput) => {
  void remember
  return input
}

/** Proposes the cause and the solution for the memory of the project. */
async function learn(
  deps: DebugDeps,
  caller: Caller,
  access: ProjectAccess,
  session: Found['session'],
  resolution: string,
  options?: EmbedOptions,
): Promise<void> {
  const { db } = deps
  const [failures, made, [run]] = await Promise.all([
    session.testRunId ? failuresOf(db, session.testRunId) : [],
    diagnosesOf(db, session.id),
    db
      .select({ storyId: runs.storyId, workflowName: runs.workflowName, purpose: runs.purpose })
      .from(runs)
      .where(eq(runs.id, session.runId)),
  ])
  // The project solved this long ago, and a later try would find it.
  if (run!.purpose === 'benchmark') return
  const learned = learnedFrom({
    sessionId: session.id,
    workflowName: run!.workflowName,
    failures,
    diagnoses: made,
    resolution,
  })
  await proposeLearned(deps, caller, access, { ...learned, storyId: run!.storyId, runId: session.runId }, options)
}

export async function changeSession(
  deps: DebugDeps,
  caller: Caller,
  key: string,
  sessionId: string,
  change:
    | { action: 'diagnose' }
    | { action: 'rating'; input: RateDiagnosisInput }
    | { action: 'close'; input: CloseDebugSessionInput },
  options?: LearnOptions,
): Promise<DebugSessionDetail> {
  const { access, session } = await workOn(deps, caller, key, sessionId)
  const userId = caller.me.user.id
  // Only the memory of the project needs to know whether to remember it.
  const body = change.action === 'close' ? closing(change.input) : 'input' in change ? change.input : {}
  await required(deps).debugAction(userId, session.id, change.action, body)
  const did = change.action === 'close' ? change.input.status : change.action === 'rating' ? 'rated' : 'reopened'
  announceDebug(deps.bus, access.project, session, did, userId)
  if (change.action === 'close') {
    const { status, resolution, remember } = change.input
    if (status === 'resolved' && resolution && remember) {
      // The session is closed by now, so nothing that goes wrong here fails the request.
      await learn(deps, caller, access, session, resolution, options).catch((error: unknown) =>
        options?.onLearnFailure?.(error),
      )
    }
  }
  return getSession(deps.db, caller.me, key, session.id)
}
