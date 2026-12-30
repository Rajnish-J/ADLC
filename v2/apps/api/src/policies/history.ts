// The Governance page looks back: at what the rules found, and at what new rules would have found.
import {
  PLACES_MAX,
  PREVIEW_RUNS,
  PROBLEMS_PAGE,
  type Me,
  type PolicyPlaces,
  type PolicyPreview,
  type PolicyProblemList,
  type PolicyRule,
  type ProblemsQuery,
} from '@adlc/contracts'
import { and, desc, eq, gt, inArray, isNull, ne, not, or, sql } from 'drizzle-orm'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import type { Db } from '../db/client.js'
import {
  policyExceptions,
  policyResults,
  projectRepositories,
  repoBranches,
  repoFiles,
  runChanges,
  runs,
  runSteps,
} from '../db/schema.js'
import { factsOf } from '../quality/facts.js'
import { toPolicyResult } from '../runs/present.js'
import { previewRun, type PastRun } from './preview.js'
import type { Owner } from './service.js'

/** What rules would have done to the latest runs: those of the project, or for own rules, those of the caller. */
export async function previewPolicies(
  db: Db,
  me: Me,
  key: string,
  owner: Owner,
  rules: PolicyRule[],
): Promise<PolicyPreview> {
  const { actor, project } = await loadProjectAccess(db, me, key)
  if (owner === 'project') assertCan(actor, 'policy.manage')
  else assertCan(actor, 'policy.personal', { ownerId: me.user.id })

  const latest = await db
    .select({ id: runs.id, workflowName: runs.workflowName, status: runs.status, finishedAt: runs.finishedAt })
    .from(runs)
    .where(
      and(
        eq(runs.projectId, project.id),
        eq(runs.purpose, 'work'),
        // Nobody began a run that expired, and a cancelled one says little.
        inArray(runs.status, ['completed', 'failed']),
        sql`${runs.finishedAt} is not null`,
        owner === 'mine' ? eq(runs.userId, me.user.id) : undefined,
      ),
    )
    .orderBy(desc(runs.finishedAt), desc(runs.id))
    .limit(PREVIEW_RUNS)
  if (latest.length === 0) return { runs: [] }

  const ids = latest.map(({ id }) => id)
  const [facts, changes, scans, approvals, exceptions] = await Promise.all([
    // The database knows the time more exactly than a Date.
    factsOf(db, project.id, latest.at(-1)!.finishedAt!, new Date(latest[0]!.finishedAt!.getTime() + 1)),
    db
      .select({ runId: runChanges.runId, changed: runChanges.files, isCut: runChanges.filesTruncated })
      .from(runChanges)
      .where(inArray(runChanges.runId, ids)),
    // Each check is about everything since the run began, so the last one says it all.
    db
      .selectDistinctOn([policyResults.runId, sql`${policyResults.rule} ->> 'kind'`], {
        runId: policyResults.runId,
        kind: sql<string>`${policyResults.rule} ->> 'kind'`,
        outcome: policyResults.outcome,
        findings: policyResults.findings,
        count: policyResults.count,
      })
      .from(policyResults)
      .where(
        and(
          inArray(policyResults.runId, ids),
          eq(policyResults.how, 'detected'),
          sql`${policyResults.rule} ->> 'kind' in ('dependencies', 'risky_changes')`,
        ),
      )
      .orderBy(policyResults.runId, sql`${policyResults.rule} ->> 'kind'`, desc(policyResults.createdAt)),
    db
      .selectDistinct({ runId: runSteps.runId })
      .from(runSteps)
      .where(and(inArray(runSteps.runId, ids), sql`${runSteps.approval} ->> 'approved' = 'true'`)),
    db
      .select({ ruleId: policyExceptions.ruleId, kind: policyExceptions.kind, path: policyExceptions.path })
      .from(policyExceptions)
      .where(
        and(
          eq(policyExceptions.projectId, project.id),
          isNull(policyExceptions.endedAt),
          isNull(policyExceptions.fingerprint),
          gt(policyExceptions.expiresAt, sql`now()`),
        ),
      ),
  ])
  const factOf = new Map(facts.map((fact) => [fact.id, fact]))
  const filesOf = new Map(changes.map(({ runId, ...files }) => [runId, files]))
  const approved = new Set(approvals.map(({ runId }) => runId))
  return {
    runs: latest.map(({ id, workflowName, status, finishedAt }) => {
      const fact = factOf.get(id)
      const said = scans.filter(({ runId }) => runId === id)
      const past: PastRun = {
        status,
        files: filesOf.get(id) ?? null,
        scans: Object.fromEntries(
          said.map(({ kind, outcome, findings, count }) => [
            kind,
            {
              paths: findings.flatMap(({ path, exceptionId }) => (path && !exceptionId ? [path] : [])),
              count,
              isChecked: outcome !== 'not_checked',
            },
          ]),
        ),
        testsGreen: fact?.testsGreen ?? null,
        gatePassed: (fact?.gatesPassed ?? 0) > 0,
        personApproved: approved.has(id),
      }
      return {
        ...{ id, workflowName, status, finishedAt: finishedAt!.toISOString() },
        ...previewRun(rules, past, exceptions),
      }
    }),
  }
}

/** What was found, or could not be checked. Every step finds the same again, so each rule is there once for a run. */
export async function listProblems(
  db: Db,
  me: Me,
  key: string,
  { runId, page }: ProblemsQuery,
): Promise<PolicyProblemList> {
  const { project } = await loadProjectAccess(db, me, key)
  const latest = db
    .selectDistinctOn([policyResults.runId, policyResults.ruleId, policyResults.how], { id: policyResults.id })
    .from(policyResults)
    .innerJoin(runs, eq(runs.id, policyResults.runId))
    .where(
      and(
        eq(runs.projectId, project.id),
        eq(runs.purpose, 'work'),
        runId === undefined ? undefined : eq(runs.id, runId),
        // What somebody's own rules found is for that person.
        or(ne(policyResults.layer, 'person'), eq(runs.userId, me.user.id)),
      ),
    )
    .orderBy(policyResults.runId, policyResults.ruleId, policyResults.how, desc(policyResults.createdAt))
  const isProblem = and(
    inArray(policyResults.id, latest),
    ne(policyResults.outcome, 'ok'),
    // An agent that does not tell its commands would fill the list with that.
    not(and(sql`${policyResults.rule} ->> 'kind' = 'commands'`, eq(policyResults.outcome, 'not_checked'))!),
  )
  const [rows, [all]] = await Promise.all([
    db
      .select({ result: policyResults, run: { id: runs.id, workflowName: runs.workflowName, status: runs.status } })
      .from(policyResults)
      .innerJoin(runs, eq(runs.id, policyResults.runId))
      .where(isProblem)
      .orderBy(desc(policyResults.createdAt), desc(policyResults.id))
      .limit(PROBLEMS_PAGE)
      .offset((page - 1) * PROBLEMS_PAGE),
    db
      .select({ total: sql<number>`count(*)::int` })
      .from(policyResults)
      .where(isProblem),
  ])
  return { problems: rows.map(({ result, run }) => ({ result: toPolicyResult(result), run })), total: all!.total }
}

/** The runs whose changes stand for a repository that is not linked. */
const PLACES_RUNS = 200

/** Folders and files to choose from. The ones that are not deep come first, because they are chosen most. */
export async function listPlaces(db: Db, me: Me, key: string): Promise<PolicyPlaces> {
  const { project } = await loadProjectAccess(db, me, key)
  const depth = sql`length(${repoFiles.path}) - length(replace(${repoFiles.path}, '/', ''))`
  const entries = (type: 'dir' | 'file') =>
    db
      .select({ path: repoFiles.path })
      .from(repoFiles)
      .innerJoin(repoBranches, eq(repoBranches.id, repoFiles.branchId))
      .innerJoin(projectRepositories, eq(projectRepositories.id, repoBranches.repositoryId))
      .where(
        and(
          eq(projectRepositories.projectId, project.id),
          eq(repoBranches.isDefault, true),
          type === 'dir' ? eq(repoFiles.type, 'dir') : ne(repoFiles.type, 'dir'),
        ),
      )
      .orderBy(depth, repoFiles.path)
      .limit(PLACES_MAX + 1)
  const [dirs, files] = await Promise.all([entries('dir'), entries('file')])
  if (files.length > 0)
    return places(
      'repository',
      dirs.map(({ path }) => `${path}/`),
      files.map(({ path }) => path),
    )

  const changed = await db
    .select({ files: runChanges.files })
    .from(runChanges)
    .innerJoin(runs, eq(runs.id, runChanges.runId))
    .where(eq(runs.projectId, project.id))
    .orderBy(desc(runs.createdAt))
    .limit(PLACES_RUNS)
  const seen = [...new Set(changed.flatMap(({ files }) => files.map(({ path }) => path)))]
  return places('runs', foldersOf(seen), byDepth(seen))
}

const byDepth = (paths: string[]) =>
  paths.sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))

/** Every folder that a file is in, with a slash at its end. */
export function foldersOf(files: readonly string[]): string[] {
  const folders = new Set<string>()
  for (const file of files) {
    for (let at = file.indexOf('/'); at >= 0; at = file.indexOf('/', at + 1)) folders.add(file.slice(0, at + 1))
  }
  return byDepth([...folders])
}

const places = (source: PolicyPlaces['source'], folders: string[], files: string[]): PolicyPlaces => ({
  source,
  folders: folders.slice(0, PLACES_MAX),
  files: files.slice(0, PLACES_MAX),
  isCut: folders.length > PLACES_MAX || files.length > PLACES_MAX,
})
