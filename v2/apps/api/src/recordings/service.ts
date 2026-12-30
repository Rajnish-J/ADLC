// Recordings: the evidence of runs, read back. Nothing is changed here. Every member sees the events, and only people
// who may read output get it (ADR 0011).
import {
  can,
  EDIT_TOOLS,
  EvidenceContentSchema,
  evidenceSettingsOf,
  PATTERN_RUNS_MAX,
  REPORTING_HARNESSES,
  SAVED_FILES_DAYS,
  storyKey,
  type CompareQuery,
  type EventContent,
  type Me,
  type RecordingAbout,
  type RecordingCompleteness,
  type RecordingExport,
  type RecordingInsights,
  type RecordingList,
  type RecordingListQuery,
  type RecordingPage,
  type RecordingQuery,
  type RecordingSummary,
  type RecurringPatternList,
  type RunComparison,
  type RunHistory,
  type WrittenSummary,
} from '@adlc/contracts'
import { and, asc, desc, eq, gt, inArray, isNotNull, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import { requireAi, type AiClient } from '../ai/client.js'
import { assertCan, loadProjectAccess, type ProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import { runArtifacts, runChanges, runEvents, runs, runSteps, stories, testRuns } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import { toChanges, toEvent, toRun, toStep } from '../runs/present.js'
import { findRun, ownerOf } from '../runs/service.js'
import { COMPARED, compareRuns, type Side } from './compare.js'
import { ENDED, isOwn, type RecordedRun } from './facts.js'
import { historyText, type PastRun } from './history.js'
import { patternsOf, recurring } from './patterns.js'
import { summaryOf, writtenSummary } from './summary.js'

export interface RecordingDeps {
  db: Db
  /** Puts a summary into words. Null without an AI provider. */
  ai: AiClient | null
}

type RunRow = typeof runs.$inferSelect
type StoryRef = Pick<typeof stories.$inferSelect, 'number' | 'title'> | null

/** So many characters of output fit into an export. */
const EXPORT_CONTENT_MAX = 20_000_000
/** How many earlier runs of a story an agent is told about. */
const HISTORY_RUNS = 5
const DAY_MS = 24 * 60 * 60 * 1000

const canReadOutput = ({ actor }: ProjectAccess) => can(actor, 'evidence.read')

// Without what only a run that goes on needs, and the workflow, which is large.
function withoutLongParts(row: RunRow): RecordingSummary['run'] {
  const { specSnapshot, pendingApproval, clientId, ...run } = toRun(row)
  void [specSnapshot, pendingApproval, clientId]
  return run
}

/** What the list and the comparison say about runs. The order stays. */
async function summariesOf(
  db: Db,
  { project }: ProjectAccess,
  found: { run: RunRow; story: StoryRef }[],
): Promise<RecordingSummary[]> {
  if (found.length === 0) return []
  const ids = found.map(({ run }) => run.id)
  const isExtended = sql`(${inArray(runEvents.type, ['log.captured', 'browser.console', 'browser.request'])}
    or ${runEvents.data} ? 'content' or (${runEvents.type} = 'command.finished' and ${runEvents.summary} is not null))`
  const [events, steps, patches] = await Promise.all([
    db
      .select({
        runId: runEvents.runId,
        events: sql<number>`count(*)::int`,
        pauses: sql<number>`(count(*) filter (where ${runEvents.type} = 'capture.paused'))::int`,
        isDeleted: sql<boolean>`bool_or(${runEvents.type} = 'evidence.deleted')`,
        expired: sql<number>`(count(*) filter (where ${runEvents.data} #>> '{content,status}' = 'expired'))::int`,
        isExtended: sql<boolean>`bool_or(${isExtended})`,
      })
      .from(runEvents)
      .where(inArray(runEvents.runId, ids))
      .groupBy(runEvents.runId),
    db
      .select({
        runId: runSteps.runId,
        nodeId: runSteps.nodeId,
        harness: runSteps.harness,
        taken: runSteps.takenFromRunId,
      })
      .from(runSteps)
      .where(and(inArray(runSteps.runId, ids), eq(runSteps.kind, 'agent')))
      .orderBy(asc(runSteps.seq)),
    db
      .select({ runId: runChanges.runId })
      .from(runChanges)
      .where(and(inArray(runChanges.runId, ids), isNotNull(runChanges.patchExpiresAt))),
  ])
  const setting = evidenceSettingsOf(project.settings).evidenceCapture
  return found.map(({ run, story }) => {
    const about = events.find(({ runId }) => runId === run.id)
    const own = steps.filter(({ runId, taken }) => runId === run.id && taken === null)
    const times = own.reduce(
      (all, { nodeId }) => all.set(nodeId, (all.get(nodeId) ?? 0) + 1),
      new Map<string, number>(),
    )
    // What is there tells more than the setting, which can have changed since then.
    const wasExtended = (about?.isExtended ?? false) || patches.some(({ runId }) => runId === run.id)
    const completeness: RecordingCompleteness = {
      agents: harnessesOf(run, own).map((harness) => ({ harness, reportsTools: reportsTools(harness) })),
      capture: wasExtended ? 'extended' : ENDED.has(run.status) ? 'basic' : setting,
      pauses: about?.pauses ?? 0,
      isDeleted: about?.isDeleted ?? false,
      expired: about?.expired ?? 0,
    }
    return {
      run: withoutLongParts(run),
      story: story && { key: storyKey(project.key, story.number), ...story },
      attempts: Math.max(0, ...times.values()),
      events: about?.events ?? 0,
      completeness,
    }
  })
}

const reportsTools = (harness: string) => REPORTING_HARNESSES.includes(harness)

/** The coding agents that worked on a run. Before the first step, the one it was started for. */
function harnessesOf(run: Pick<RunRow, 'harness'>, steps: readonly { harness: string | null }[]): string[] {
  const names = steps.map(({ harness }) => harness).filter((name) => name !== null)
  return [...new Set(names.length > 0 ? names : run.harness ? [run.harness] : [])]
}

const withStory = (db: Db) =>
  db
    .select({ run: runs, story: { number: stories.number, title: stories.title } })
    .from(runs)
    .leftJoin(stories, eq(stories.id, runs.storyId))

/** For `ILIKE`, which gives these characters a meaning. */
const literally = (text: string) => text.replace(/[\\%_]/g, '\\$&')

export async function listRecordings(
  { db }: RecordingDeps,
  me: Me,
  key: string,
  query: RecordingListQuery,
): Promise<RecordingList> {
  const access = await loadProjectAccess(db, me, key)
  const ofProject = and(eq(runs.projectId, access.project.id), eq(runs.purpose, 'work'))
  const { story, agent, workflow, result, file, failedCommand, limit, before } = query
  const path = file && `%${literally(file)}%`
  const filters: (SQL | undefined)[] = [
    story ? eq(stories.number, story) : undefined,
    agent
      ? sql`(exists (select 1 from run_steps s where s.run_id = ${runs.id} and s.harness = ${agent} and s.taken_from_run_id is null)
          or (${runs.harness} = ${agent} and not exists (select 1 from run_steps s where s.run_id = ${runs.id} and s.harness is not null)))`
      : undefined,
    workflow ? eq(runs.workflowName, workflow) : undefined,
    result ? eq(runs.status, result) : undefined,
    path
      ? sql`(exists (select 1 from run_changes c, jsonb_array_elements(c.files) f where c.run_id = ${runs.id} and f->>'path' ilike ${path})
          or exists (select 1 from run_events e where e.run_id = ${runs.id} and e.type = 'file.changed' and e.path ilike ${path}))`
      : undefined,
    failedCommand
      ? sql`exists (select 1 from run_events e where e.run_id = ${runs.id} and e.type = 'command.finished' and (e.data->>'exitCode') is distinct from '0')`
      : undefined,
    // Compared in the database, which keeps more of a time than JavaScript does.
    before
      ? sql`(${runs.createdAt}, ${runs.id}) < (select created_at, id from runs where id = ${before} and project_id = ${access.project.id})`
      : undefined,
  ]
  const [rows, names] = await Promise.all([
    withStory(db)
      .where(and(ofProject, ...filters))
      .orderBy(desc(runs.createdAt), desc(runs.id))
      // One more than asked for tells whether there is an older page.
      .limit(limit + 1),
    db.selectDistinct({ name: runs.workflowName }).from(runs).where(ofProject).orderBy(asc(runs.workflowName)),
  ])
  const page = rows.slice(0, limit)
  return {
    recordings: await summariesOf(db, access, page),
    workflows: names.map(({ name }) => name),
    nextCursor: rows.length > limit ? page.at(-1)!.run.id : null,
  }
}

/** A run of the project, with its story. */
async function findRecording(db: Db, access: ProjectAccess, runId: string) {
  const { id } = await findRun(db, access, runId)
  const [found] = await withStory(db).where(eq(runs.id, id))
  if (!found) throw notFound('There is no such run.')
  return found
}

const stepsOf = async (db: Db, runId: string) =>
  (await db.select().from(runSteps).where(eq(runSteps.runId, runId)).orderBy(asc(runSteps.seq))).map(toStep)

export async function getAbout({ db }: RecordingDeps, me: Me, key: string, runId: string): Promise<RecordingAbout> {
  const access = await loadProjectAccess(db, me, key)
  const found = await findRecording(db, access, runId)
  const { id } = found.run
  const [[summary], steps, [changes], saved, retries, ownerId] = await Promise.all([
    summariesOf(db, access, [found]),
    stepsOf(db, id),
    db.select().from(runChanges).where(eq(runChanges.runId, id)),
    db
      .select({ stepId: runEvents.stepId, at: sql<string>`min(${runEvents.at})` })
      .from(runEvents)
      .where(and(eq(runEvents.runId, id), eq(runEvents.type, 'files.saved'), isNotNull(runEvents.stepId)))
      .groupBy(runEvents.stepId),
    db
      .select({ id: runs.id, fromStepId: runs.fromStepId, status: runs.status })
      .from(runs)
      .where(eq(runs.parentRunId, id))
      .orderBy(desc(runs.createdAt)),
    ownerOf(db, found.run),
  ])
  return {
    ...summary!,
    steps,
    changes: changes ? toChanges(changes, canReadOutput(access)) : null,
    saved: saved.map(({ stepId, at }) => ({
      stepId: stepId!,
      until: new Date(new Date(at).getTime() + SAVED_FILES_DAYS * DAY_MS).toISOString(),
    })),
    retries,
    canReadOutput: canReadOutput(access),
    canRetry: can(access.actor, 'run.start', { ownerId }),
    canSeeScores: can(access.actor, 'quality.view'),
  }
}

/** The events after a number. New ones always get higher numbers, so no page skips or repeats one. */
export async function getEvents(
  { db }: RecordingDeps,
  me: Me,
  key: string,
  runId: string,
  { after, limit }: RecordingQuery,
): Promise<RecordingPage> {
  const run = await findRun(db, await loadProjectAccess(db, me, key), runId)
  const rows = await db
    .select()
    .from(runEvents)
    .where(and(eq(runEvents.runId, run.id), after === undefined ? undefined : gt(runEvents.seq, after)))
    .orderBy(asc(runEvents.seq))
    .limit(limit + 1)
  const page = rows.slice(0, limit)
  return { events: page.map(toEvent), nextAfter: rows.length > limit ? page.at(-1)!.seq : null }
}

export async function getContent(
  { db }: RecordingDeps,
  me: Me,
  key: string,
  runId: string,
  seqText: string,
): Promise<EventContent> {
  const access = await loadProjectAccess(db, me, key)
  const run = await findRun(db, access, runId)
  assertCan(access.actor, 'evidence.read')
  const seq = /^\d{1,9}$/.test(seqText) ? Number(seqText) : -1
  const [found] = await db
    .select({ data: runEvents.data, content: runArtifacts.content })
    .from(runEvents)
    .leftJoin(runArtifacts, and(eq(runArtifacts.runId, runEvents.runId), eq(runArtifacts.seq, runEvents.seq)))
    .where(and(eq(runEvents.runId, run.id), eq(runEvents.seq, seq)))
  if (!found) throw notFound('There is no such event.')
  const about = EvidenceContentSchema.safeParse(found.data.content).data
  return {
    content: found.content,
    kind: about?.kind ?? null,
    status: about?.status ?? null,
    truncated: about?.truncated ?? false,
  }
}

/** All of a recording as one file. It holds output only for a person who may read it. */
export async function exportRecording(
  deps: RecordingDeps,
  me: Me,
  key: string,
  runId: string,
): Promise<RecordingExport> {
  const { db } = deps
  const { canReadOutput: withContents, canRetry, canSeeScores, saved, ...about } = await getAbout(deps, me, key, runId)
  void [canRetry, canSeeScores, saved] // About the person who looks, and about one computer.
  const { id } = about.run
  const events = await db.select().from(runEvents).where(eq(runEvents.runId, id)).orderBy(asc(runEvents.seq))
  let contents: Record<string, string> | null = null
  let contentsTruncated = false
  if (withContents) {
    const sized = db
      .select({
        seq: runArtifacts.seq,
        content: runArtifacts.content,
        total: sql<number>`sum(${runArtifacts.size}) over (order by ${runArtifacts.seq})`.as('total'),
      })
      .from(runArtifacts)
      .where(eq(runArtifacts.runId, id))
      .as('sized')
    const [rows, [all]] = await Promise.all([
      db.select().from(sized).where(lt(sized.total, EXPORT_CONTENT_MAX)),
      db
        .select({ count: sql<number>`count(*)::int` })
        .from(runArtifacts)
        .where(eq(runArtifacts.runId, id)),
    ])
    contents = Object.fromEntries(rows.map(({ seq, content }) => [String(seq), content]))
    contentsTruncated = rows.length < all!.count
  }
  return {
    format: 'adlc-recording',
    version: 1,
    exportedAt: new Date().toISOString(),
    ...about,
    events: events.map(toEvent),
    contents,
    contentsTruncated,
  }
}

/** What the rules look at. Without edits and commands that worked, it stays small for a long run too. */
const isTelling = or(
  inArray(runEvents.type, [
    'plan.submitted',
    'approval.decided',
    'gate.evaluated',
    'step.completed',
    'step.taken_over',
    'file.changed',
    'command.finished',
    'test.finished',
    'browser.request',
    'browser.console',
    'tool.failed',
  ]),
  and(eq(runEvents.type, 'tool.called'), inArray(runEvents.tool, [...EDIT_TOOLS])),
)
/** The same for many runs at once: only what a pattern can be made of. */
const isPattern = or(
  inArray(runEvents.type, ['plan.submitted', 'gate.evaluated', 'file.changed', 'tool.failed']),
  and(eq(runEvents.type, 'tool.called'), inArray(runEvents.tool, [...EDIT_TOOLS])),
  and(eq(runEvents.type, 'command.finished'), sql`(${runEvents.data}->>'exitCode') is distinct from '0'`),
  and(eq(runEvents.type, 'test.finished'), sql`${runEvents.data}->>'result' = 'failed'`),
)

type Recorded = RecordedRun & { row: RunRow }

/** The runs as the rules need them, in the same order. */
async function recordedRuns(db: Db, rows: readonly RunRow[], which: SQL | undefined): Promise<Recorded[]> {
  if (rows.length === 0) return []
  const ids = rows.map(({ id }) => id)
  const [steps, events, changes, tests] = await Promise.all([
    db.select().from(runSteps).where(inArray(runSteps.runId, ids)).orderBy(asc(runSteps.seq)),
    db
      .select({
        runId: runEvents.runId,
        seq: runEvents.seq,
        type: runEvents.type,
        stepId: runEvents.stepId,
        tool: runEvents.tool,
        path: runEvents.path,
        summary: runEvents.summary,
        data: runEvents.data,
      })
      .from(runEvents)
      .where(and(inArray(runEvents.runId, ids), which))
      .orderBy(asc(runEvents.seq)),
    db
      .select({ runId: runChanges.runId, files: runChanges.files, patch: runChanges.patch })
      .from(runChanges)
      .where(inArray(runChanges.runId, ids)),
    db.select().from(testRuns).where(inArray(testRuns.runId, ids)).orderBy(asc(testRuns.startedAt)),
  ])
  const by = <Row extends { runId: string }>(all: Row[]) => {
    const found = new Map<string, Row[]>()
    for (const row of all) {
      const list = found.get(row.runId)
      if (list) list.push(row)
      else found.set(row.runId, [row])
    }
    return (id: string) => found.get(id) ?? []
  }
  const [stepsIn, eventsIn, changesIn, testsIn] = [by(steps), by(events), by(changes), by(tests)]
  return rows.map((row) => ({
    row,
    status: row.status,
    steps: stepsIn(row.id).map(toStep),
    events: eventsIn(row.id),
    changes: changesIn(row.id)[0] ?? null,
    testRuns: testsIn(row.id),
  }))
}

export async function getInsights(
  { db }: RecordingDeps,
  me: Me,
  key: string,
  runId: string,
): Promise<RecordingInsights> {
  const run = await findRun(db, await loadProjectAccess(db, me, key), runId)
  const [recorded] = await recordedRuns(db, [run], isTelling)
  return { summary: summaryOf(recorded!), patterns: patternsOf(recorded!) }
}

/** The summary in the words of the AI provider. What happened then leaves the platform, so an owner has to allow it. */
export async function writeSummary(
  { db, ai }: RecordingDeps,
  me: Me,
  key: string,
  runId: string,
): Promise<WrittenSummary> {
  const access = await loadProjectAccess(db, me, key)
  const run = await findRun(db, access, runId)
  assertCan(access.actor, 'evidence.read')
  if (!evidenceSettingsOf(access.project.settings).evidenceToAi) {
    throw new HttpError(409, 'ai_off', 'This project does not send evidence to the AI provider. An owner can allow it.')
  }
  const client = requireAi(ai)
  const [recorded] = await recordedRuns(db, [run], isTelling)
  return { summary: await writtenSummary(client, summaryOf(recorded!)) }
}

export async function getPatterns({ db }: RecordingDeps, me: Me, key: string): Promise<RecurringPatternList> {
  const { project } = await loadProjectAccess(db, me, key)
  const rows = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.projectId, project.id),
        eq(runs.purpose, 'work'),
        inArray(runs.status, [...ENDED]),
        isNotNull(runs.startedAt),
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(PATTERN_RUNS_MAX)
  const recorded = await recordedRuns(db, rows, isPattern)
  const patterns = recurring(
    recorded.map((run) => ({
      id: run.row.id,
      createdAt: run.row.createdAt.toISOString(),
      workflowName: run.row.workflowName,
      harnesses: harnessesOf(run.row, run.steps.filter(isOwn)),
      patterns: patternsOf(run),
    })),
  )
  return { runs: rows.length, patterns }
}

export async function compare({ db }: RecordingDeps, me: Me, key: string, query: CompareQuery): Promise<RunComparison> {
  const access = await loadProjectAccess(db, me, key)
  const load = async (runId: string) => {
    const found = await findRecording(db, access, runId)
    const { id } = found.run
    const [[summary], steps, events, [changes], tests] = await Promise.all([
      summariesOf(db, access, [found]),
      stepsOf(db, id),
      db
        .select()
        .from(runEvents)
        .where(and(eq(runEvents.runId, id), inArray(runEvents.type, [...COMPARED])))
        .orderBy(asc(runEvents.seq)),
      db.select({ files: runChanges.files }).from(runChanges).where(eq(runChanges.runId, id)),
      db.select().from(testRuns).where(eq(testRuns.runId, id)).orderBy(asc(testRuns.startedAt)),
    ])
    const { status, workflowId, specSnapshot, startedAt, finishedAt, storyId } = found.run
    const side: Side = {
      status,
      workflowId,
      nodes: specSnapshot.nodes.map((node) => node.id),
      steps,
      events: events.map(toEvent),
      files: changes?.files ?? [],
      reportsTools: summary!.completeness.agents.every((agent) => agent.reportsTools),
    }
    const last = tests.at(-1)
    const about: RunComparison['a'] = {
      ...summary!,
      durationMs: startedAt && finishedAt ? Math.max(0, finishedAt.getTime() - startedAt.getTime()) : null,
      tests: last
        ? { runs: tests.length, passed: last.passed, failed: last.failed + last.broken, skipped: last.skipped }
        : null,
    }
    return { side, about, storyId }
  }
  const [a, b] = await Promise.all([load(query.a), load(query.b)])
  return {
    a: a.about,
    b: b.about,
    isSameStory: a.storyId !== null && a.storyId === b.storyId,
    ...compareRuns(a.side, b.side),
  }
}

/** What an agent is told of earlier work on the same story. Every member can read all of it in the recordings. */
export async function getHistory({ db }: RecordingDeps, me: Me, key: string, runId: string): Promise<RunHistory> {
  const run = await findRun(db, await loadProjectAccess(db, me, key), runId)
  // The run that this one tries again from comes along when neither has a story.
  const related = run.storyId
    ? eq(runs.storyId, run.storyId)
    : run.parentRunId
      ? eq(runs.id, run.parentRunId)
      : sql`false`
  const earlier = await db
    .select()
    .from(runs)
    .where(
      and(
        eq(runs.projectId, run.projectId),
        // A try of a benchmark must not learn from others, and work has nothing to learn from a try.
        eq(runs.purpose, 'work'),
        run.purpose === 'work' ? related : sql`false`,
        ne(runs.id, run.id),
        isNotNull(runs.startedAt),
      ),
    )
    .orderBy(desc(runs.createdAt), desc(runs.id))
    .limit(HISTORY_RUNS)
  const past = (await recordedRuns(db, [run, ...earlier], isTelling)).map(({ row, ...recorded }): PastRun => ({
    ...recorded,
    createdAt: row.createdAt.toISOString(),
    workflowName: row.workflowName,
    harness: row.harness,
  }))
  return { text: historyText({ ...past[0]!, instruction: run.retryInstruction }, past.slice(1)) }
}
