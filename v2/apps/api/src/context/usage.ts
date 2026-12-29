// How good the packages were for real runs: what the steps opened and changed, against what they were given. All of it
// comes from the evidence of the run. Every agent has the files that it changed, because Git finds them. Only some tell
// what they open, and for the others that is not known, which is something else than not used.
import type { CodePiece, ContextPiece, ContextQualityWeek, ContextUse } from '@adlc/contracts'
import { and, desc, eq, gte, inArray, isNotNull, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { contextPackages, runEvents, runs } from '../db/schema.js'

const WEEKS = 12
/** Of the packages, the latest. A week that is not complete because of it is left out. */
const PACKAGES_MAX = 2_000
const WEEK_MS = 7 * 86_400_000

const USED_EVENTS = ['context.given', 'tool.called', 'file.changed', 'capture.paused'] as const

export interface UseEvent {
  runId: string
  stepId: string | null
  type: string
  path: string | null
  /** How a file changed. */
  change: string | null
  /** Where the paths of the run start in the repository. */
  folder: string | null
}

export interface StepUse {
  /** Files that were there before and that the step changed. Null when the recording was paused. */
  changed: Set<string> | null
  /** Null when the agent does not tell what it opens. */
  opened: Set<string> | null
}

const keyOf = (runId: string, stepId: string) => `${runId} ${stepId}`

export function usesOf(events: readonly UseEvent[]): (runId: string, stepId: string) => StepUse {
  const paused = new Set(events.filter(({ type }) => type === 'capture.paused').map(({ runId }) => runId))
  const folders = new Map(events.flatMap(({ runId, folder }) => (folder ? [[runId, folder] as const] : [])))
  const steps = new Map<string, { changed: Set<string>; opened: Set<string> | null }>()
  for (const { runId, stepId, type, path, change } of events) {
    if (stepId === null) continue
    const key = keyOf(runId, stepId)
    const step = steps.get(key) ?? { changed: new Set(), opened: null }
    steps.set(key, step)
    const full = path === null ? null : `${folders.get(runId) ?? ''}${path}`
    // An agent that tells any of its tools tells all of them.
    if (type === 'tool.called') step.opened ??= new Set()
    if (type === 'tool.called' && full) step.opened!.add(full)
    // A file that is new, or that has another name now, could not be in the package.
    if (type === 'file.changed' && full && (change === 'modified' || change === 'deleted')) step.changed.add(full)
  }
  return (runId, stepId) => {
    // What happened during a pause is not known, so neither is what did not happen.
    if (paused.has(runId)) return { changed: null, opened: null }
    return steps.get(keyOf(runId, stepId)) ?? { changed: new Set(), opened: null }
  }
}

export const useOfPiece = ({ changed, opened }: StepUse, piece: ContextPiece): ContextUse => {
  if (piece.type !== 'code') return 'not_known'
  if (changed?.has(piece.path)) return 'changed'
  if (!opened) return 'not_known'
  return opened.has(piece.path) ? 'opened' : 'not_opened'
}

/** The Monday of the week, in UTC. */
export function weekOf(date: Date): string {
  const day = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()))
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7))
  return day.toISOString().slice(0, 10)
}

export interface GivenPackage {
  runId: string
  stepId: string
  createdAt: Date
  pieces: ContextPiece[]
}

const pathsOf = (pieces: readonly ContextPiece[]) =>
  pieces.filter((piece): piece is CodePiece => piece.type === 'code').map(({ path }) => path)

/** The numbers by week, oldest first. A step with a package for its plan and one for its work counts once. */
export function qualityOf(
  packages: readonly GivenPackage[],
  events: readonly UseEvent[],
  without: readonly { runId: string; stepId: string | null; at: Date }[],
): ContextQualityWeek[] {
  const weeks = new Map<string, ContextQualityWeek>()
  const weekAt = (date: Date) => {
    const week = weekOf(date)
    const found = weeks.get(week) ?? {
      week,
      steps: 0,
      without: 0,
      changed: { files: 0, found: 0 },
      given: { steps: 0, files: 0, used: 0 },
      notKnown: 0,
    }
    weeks.set(week, found)
    return found
  }
  const steps = new Map<string, GivenPackage & { paths: Set<string> }>()
  for (const one of packages) {
    const key = keyOf(one.runId, one.stepId)
    const step = steps.get(key) ?? { ...one, paths: new Set() }
    for (const path of pathsOf(one.pieces)) step.paths.add(path)
    if (one.createdAt < step.createdAt) step.createdAt = one.createdAt
    steps.set(key, step)
  }
  const useOf = usesOf(events)
  for (const { runId, stepId, createdAt, paths } of steps.values()) {
    const week = weekAt(createdAt)
    const { changed, opened } = useOf(runId, stepId)
    week.steps++
    if (changed) {
      week.changed.files += changed.size
      week.changed.found += [...changed].filter((path) => paths.has(path)).length
    }
    if (opened) {
      week.given.steps++
      week.given.files += paths.size
      week.given.used += [...paths].filter((path) => opened.has(path) || changed?.has(path)).length
    } else week.notKnown++
  }
  const seen = new Set(steps.keys())
  for (const { runId, stepId, at } of without) {
    const key = keyOf(runId, stepId ?? '')
    // It had one for another part of its work, or it is on the list twice.
    if (seen.has(key)) continue
    seen.add(key)
    weekAt(at).without++
  }
  return [...weeks.values()].sort((a, b) => (a.week < b.week ? -1 : 1))
}

/** What the steps of these runs did. Each file counts once, however often it was opened. */
export function useEventsOf(db: Db, runIds: string[]): Promise<UseEvent[]> {
  if (runIds.length === 0) return Promise.resolve([])
  return db
    .selectDistinct({
      runId: runEvents.runId,
      stepId: runEvents.stepId,
      type: runEvents.type,
      path: runEvents.path,
      change: sql<string | null>`run_events.data ->> 'change'`,
      folder: sql<string | null>`run_events.data ->> 'folder'`,
    })
    .from(runEvents)
    .where(and(inArray(runEvents.runId, runIds), inArray(runEvents.type, [...USED_EVENTS])))
}

export async function qualityOfProject(db: Db, projectId: string, now = new Date()): Promise<ContextQualityWeek[]> {
  const since = new Date(Date.parse(weekOf(now)) - (WEEKS - 1) * WEEK_MS)
  const { runId, stepId, createdAt, pieces } = contextPackages
  const [packages, without] = await Promise.all([
    db
      .select({ runId: sql<string>`${runId}`, stepId: sql<string>`${stepId}`, createdAt, pieces })
      .from(contextPackages)
      .where(and(eq(contextPackages.projectId, projectId), isNotNull(runId), gte(createdAt, since)))
      .orderBy(desc(createdAt))
      .limit(PACKAGES_MAX),
    db
      .select({ runId: runEvents.runId, stepId: runEvents.stepId, at: runEvents.at })
      .from(runEvents)
      .innerJoin(runs, eq(runs.id, runEvents.runId))
      .where(and(eq(runs.projectId, projectId), eq(runEvents.type, 'context.missing'), gte(runEvents.at, since))),
  ])
  const events = await useEventsOf(db, [...new Set(packages.map((one) => one.runId))])
  const weeks = qualityOf(packages, events, without)
  if (packages.length < PACKAGES_MAX) return weeks
  const cut = weekOf(packages.at(-1)!.createdAt)
  return weeks.filter(({ week }) => week > cut)
}
