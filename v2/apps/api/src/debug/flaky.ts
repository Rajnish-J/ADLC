// Tests that both pass and fail on the same code. The rule is the one of docs/research/154-test-reports-and-evidence-
// sources.md: the same test has the same runner, file and full name, and the same code has the same tree hash.
import { FLAKY_DAYS, type FlakyTest, type TestCase, type TestRunner } from '@adlc/contracts'
import { and, eq, gte, inArray, isNotNull, isNull, sql } from 'drizzle-orm'
import type { Db } from '../db/client.js'
import { runs, testResults, testRuns } from '../db/schema.js'

const DAY = 86_400_000
/** How far back the numbers go. */
const COUNTED_DAYS = 90
const LISTED_MAX = 100
/** Far more than a project has in 90 days. */
const VERSIONS_MAX = 5_000

/** What one version of the code says about one test: it passed on it, and it failed on it. */
export interface FlakyVersion {
  runner: TestRunner
  file: string | null
  name: string
  runs: number
  failed: number
  firstPassed: Date
  firstFailed: Date
  lastFailed: Date
}

const later = (a: Date, b: Date) => (a > b ? a : b)
export const testKey = ({ runner, file, name }: Pick<FlakyTest, 'runner' | 'file' | 'name'>) =>
  JSON.stringify([runner, file, name])

/** Adds up the versions of the code. A test without a sign in the last 30 days is not called flaky any more. */
export function flakyFrom(versions: FlakyVersion[], now: Date): FlakyTest[] {
  const found = new Map<string, Omit<FlakyTest, 'since' | 'lastSeen'> & { since: Date; lastSeen: Date }>()
  for (const { firstPassed, firstFailed, lastFailed, ...test } of versions) {
    // Only with both a pass and a failure is there a sign. Each failure after that is another one.
    const since = later(firstPassed, firstFailed)
    const lastSeen = later(since, lastFailed)
    const key = testKey(test)
    const other = found.get(key)
    if (!other) found.set(key, { ...test, since, lastSeen })
    else {
      other.runs += test.runs
      other.failed += test.failed
      if (since < other.since) other.since = since
      other.lastSeen = later(other.lastSeen, lastSeen)
    }
  }
  return [...found.values()]
    .filter(({ lastSeen }) => now.getTime() - lastSeen.getTime() <= FLAKY_DAYS * DAY)
    .sort((a, b) => b.lastSeen.getTime() - a.lastSeen.getTime())
    .map((test) => ({ ...test, since: test.since.toISOString(), lastSeen: test.lastSeen.toISOString() }))
}

/** @param names Only the tests with these names. */
async function versionsOf(db: Db, projectId: string, names?: string[]): Promise<FlakyVersion[]> {
  // One row for each test of a run. A name that a run has twice, for example once for each browser, is left out: one of
  // the two can fail for a reason of its own.
  const one = db
    .select({
      testRunId: testResults.testRunId,
      file: testResults.file,
      name: testResults.name,
      status: sql<string>`min(${testResults.status})`.as('one_status'),
      retries: sql<number>`max(${testResults.retries})`.as('one_retries'),
    })
    .from(testResults)
    .innerJoin(testRuns, eq(testRuns.id, testResults.testRunId))
    .innerJoin(runs, eq(runs.id, testRuns.runId))
    .where(
      and(
        eq(runs.projectId, projectId),
        eq(runs.purpose, 'work'),
        gte(testRuns.finishedAt, new Date(Date.now() - COUNTED_DAYS * DAY)),
        isNotNull(testRuns.treeHash),
        // A test run that was stopped, or that has no results, says nothing. Neither does a file that was not loaded.
        isNotNull(testRuns.exitCode),
        isNull(testRuns.problem),
        isNotNull(testResults.name),
        names ? inArray(testResults.name, names) : undefined,
      ),
    )
    .groupBy(testResults.testRunId, testResults.file, testResults.name)
    .having(sql`count(*) = 1`)
    .as('one')
  const passed = sql`${one.status} = 'passed'`
  // One that passed at another try did both.
  const failed = sql`(${one.status} = 'failed' or (${one.status} = 'passed' and ${one.retries} > 0))`
  const time = testRuns.finishedAt
  const rows = await db
    .select({
      runner: testRuns.runner,
      file: one.file,
      name: one.name,
      runs: sql<number>`count(*)`.mapWith(Number),
      failed: sql<number>`count(*) filter (where ${failed})`.mapWith(Number),
      firstPassed: sql<Date>`min(${time}) filter (where ${passed})`.mapWith(time),
      firstFailed: sql<Date>`min(${time}) filter (where ${failed})`.mapWith(time),
      lastFailed: sql<Date>`max(${time}) filter (where ${failed})`.mapWith(time),
    })
    .from(one)
    .innerJoin(testRuns, eq(testRuns.id, one.testRunId))
    .where(sql`${one.status} in ('passed', 'failed')`)
    .groupBy(testRuns.runner, one.file, one.name, testRuns.treeHash)
    .having(sql`bool_or(${passed}) and bool_or(${failed})`)
    .limit(VERSIONS_MAX)
  return rows.map((row) => ({ ...row, name: row.name! }))
}

/** The tests of a project that are known to be flaky. */
export const flakyTestsOf = async (db: Db, projectId: string): Promise<FlakyTest[]> =>
  flakyFrom(await versionsOf(db, projectId), new Date()).slice(0, LISTED_MAX)

/** Those of these failed tests that are known to be flaky. */
export async function flakyAmong(
  db: Db,
  projectId: string,
  runner: TestRunner,
  failures: Pick<TestCase, 'file' | 'name'>[],
): Promise<FlakyTest[]> {
  const wanted = failures.flatMap(({ file, name }) => (name === null ? [] : [{ runner, file, name }]))
  if (wanted.length === 0) return []
  const keys = new Set(wanted.map(testKey))
  const versions = await versionsOf(db, projectId, [...new Set(wanted.map(({ name }) => name))])
  return flakyFrom(versions, new Date()).filter((test) => keys.has(testKey(test)))
}
