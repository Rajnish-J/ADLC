// A debug session from a failed run at GitHub: its test report is read from the files that the run kept, and goes the same
// way as one from VS Code. Only for a commit that a run of the platform made, because a session belongs to a run.
import { createHash } from 'node:crypto'
import { CiRunIdSchema, evidenceSettingsOf, TEST_RESULTS_MAX, type CiDebugReceipt } from '@adlc/contracts'
import {
  cleanTests,
  cleanText,
  countsOf,
  HIDDEN,
  ProjectPaths,
  readReport,
  ReportProblem,
  runnerOf,
  zipEntries,
  zipText,
  type ReportedTest,
  type TestRunner,
} from '@adlc/core/reports'
import { z } from 'zod'
import { assertCan, loadProjectAccess } from '../auth/access.js'
import { announceDebug } from '../debug/announce.js'
import { HttpError, notFound } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { required, type RunDeps } from '../runs/service.js'
import { repositoryToken } from './connections.js'
import { GitHubRunSchema, pathOf, runsOfCommits, stateOf, type DeliveryReader } from './delivery.js'
import { requireRepository } from './link.js'

const ARTIFACTS_MAX = 5
const ARTIFACT_MAX_BYTES = 30 * 1024 * 1024
const REPORTS_MAX = 30
const REPORT_MAX_BYTES = 10 * 1024 * 1024
/** Files that are more likely a report than others. */
const LIKELY = /test|report|junit|result|playwright|vitest|jest|pytest/i

const ArtifactsBody = z.object({
  artifacts: z.array(
    z.object({ id: z.int(), name: z.string(), size_in_bytes: z.int().nonnegative(), expired: z.boolean() }),
  ),
})

interface FoundReport {
  runner: TestRunner
  tests: ReportedTest[]
}

/** The reports in a zip. What cannot be read is left out: a build keeps many files that are none. */
export async function reportsIn(zip: Uint8Array, repositoryName: string): Promise<FoundReport[]> {
  const entries = [...(zipEntries(zip) ?? [])]
    .filter(([name, { size }]) => /\.(xml|json)$/i.test(name) && size <= REPORT_MAX_BYTES)
    .sort(([a], [b]) => Number(LIKELY.test(b)) - Number(LIKELY.test(a)))
    .slice(0, REPORTS_MAX)
  // Where the computers of GitHub check a repository out: Linux, macOS and Windows.
  const roots = ['/home/runner/work', '/Users/runner/work', 'D:/a'].map(
    (root) => `${root}/${repositoryName}/${repositoryName}`,
  )
  const paths = new ProjectPaths(...roots)
  const found: FoundReport[] = []
  for (const [name, entry] of entries) {
    const text = await zipText(zip, entry, REPORT_MAX_BYTES)
    const runner = text && runnerOf(name, text)
    if (!runner) continue
    try {
      found.push({ runner, tests: readReport(runner, text, paths) })
    } catch (error) {
      if (!(error instanceof ReportProblem)) throw error
    }
  }
  return found
}

/** The tests of the runner with the most failures. A test run of the platform has one runner. */
export function mostFailed(reports: readonly FoundReport[]): FoundReport | null {
  const byRunner = new Map<TestRunner, ReportedTest[]>()
  for (const { runner, tests } of reports) byRunner.set(runner, [...(byRunner.get(runner) ?? []), ...tests])
  const failedIn = (tests: ReportedTest[]) => tests.filter(({ status }) => status === 'failed').length
  const [worst] = [...byRunner].sort(([, a], [, b]) => failedIn(b) - failedIn(a))
  return worst && failedIn(worst[1]) > 0 ? { runner: worst[0], tests: worst[1] } : null
}

/** The same for the same attempt, so that asking twice opens one session. */
function idOf(...parts: (string | number)[]): string {
  const hex = createHash('sha256').update(parts.join('/')).digest('hex')
  const variant = ((Number.parseInt(hex[16]!, 16) & 3) | 8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export async function debugCiRun(
  deps: RunDeps,
  reader: DeliveryReader,
  caller: Caller,
  key: string,
  ciRunId: string,
): Promise<CiDebugReceipt> {
  const { db } = deps
  const { github } = reader.deps
  const access = await loadProjectAccess(db, caller.me, key)
  const id = CiRunIdSchema.safeParse(Number(ciRunId)).data
  if (!id) throw notFound('There is no such run at GitHub.')
  const repository = await requireRepository(db, access)
  const token = await repositoryToken(reader.deps, repository, 'actions')
  const base = `${pathOf(repository)}/actions`
  const ciRun = await github.get(`${base}/runs/${id}`, token, GitHubRunSchema)
  const [run] = await runsOfCommits(db, access.project.id, [ciRun.head_sha])
  if (!run) {
    throw new HttpError(409, 'not_from_a_run', 'No run of ADLC made this commit. Look at the failure at GitHub.')
  }
  assertCan(access.actor, 'debug.run', { ownerId: run.userId })
  if (stateOf(ciRun) !== 'failed') throw new HttpError(409, 'ci_not_failed', 'This run at GitHub did not fail.')
  // GitHub gives files only to somebody it knows, also those of a public repository.
  if (!token) {
    throw new HttpError(409, 'github_missing_rights', 'Connect GitHub first. Without that, its files cannot be read.')
  }

  const { artifacts } = await github.get(`${base}/runs/${id}/artifacts?per_page=100`, token, ArtifactsBody)
  const usable = artifacts
    .filter(({ expired, size_in_bytes: size }) => !expired && size <= ARTIFACT_MAX_BYTES)
    .sort((a, b) => Number(LIKELY.test(b.name)) - Number(LIKELY.test(a.name)))
    .slice(0, ARTIFACTS_MAX)
  const reports: FoundReport[] = []
  // One after the other, so that only one is in memory.
  for (const { id: artifactId } of usable) {
    const zip = await github.artifact(`${base}/artifacts/${artifactId}/zip`, token, ARTIFACT_MAX_BYTES)
    if (zip) reports.push(...(await reportsIn(zip, repository.name)))
  }
  const report = mostFailed(reports)
  if (!report) {
    throw new HttpError(
      409,
      'no_test_report',
      reports.length > 0
        ? 'The tests in the report of this run passed, so something else failed. Look at its log at GitHub.'
        : 'This run kept no test report. Let its workflow upload one, for example JUnit XML, with actions/upload-artifact.',
    )
  }

  const { evidenceCapture, evidenceDays } = evidenceSettingsOf(access.project.settings)
  const results = cleanTests(report.tests, { secrets: [], root: '', max: TEST_RESULTS_MAX })
  const userId = caller.me.user.id
  const body = {
    id: idOf(repository.id, run.id, id, ciRun.run_attempt),
    runner: report.runner,
    name: cleanText(`GitHub: ${ciRun.name || 'Workflow'}`, 100, []) || HIDDEN,
    command: null,
    commitSha: ciRun.head_sha,
    treeHash: null,
    ...countsOf(report.tests),
    exitCode: null,
    problem: null,
    isHealthy: null,
    isPartial: false,
    startedAt: ciRun.run_started_at ?? ciRun.created_at,
    finishedAt: ciRun.updated_at,
    keepDays: evidenceDays,
    results: results.map(({ error, stack, ...result }) => ({
      ...result,
      // What a test printed is output. A project that does not record output does not get it from here either.
      ...(evidenceCapture === 'extended'
        ? { error: error ?? null, stack: stack ?? null }
        : { error: null, stack: null }),
    })),
  }
  const sessionId = await required(deps).addTestRun(userId, run.id, body, 'ci-test-runs')
  if (!sessionId) throw notFound('There is no such debug session.')
  announceDebug(deps.bus, access.project, { id: sessionId, runId: run.id }, 'opened', userId)
  return { sessionId }
}
