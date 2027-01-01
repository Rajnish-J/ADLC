// Reads what the measures look at, for thousands of runs with a few queries. No query asks who started a run.
import type { PolicyEffect } from '@adlc/contracts'
import { and, asc, desc, eq, gte, inArray, isNull, lte, ne, sql } from 'drizzle-orm'
import { isTestFile } from '@adlc/core'
import type { Db } from '../db/client.js'
import { policyResults, runChanges, runEvents, runs, runSteps, stepAssignments, testRuns } from '../db/schema.js'
import { ENDED } from '../recordings/facts.js'
import { lostTests, testsGreenAt, waitedIn, type RunFacts } from './measures.js'

const number = (value: unknown) => (value === null ? null : Number(value))
/** A sum that is null when one of its parts is missing. A step that did not come to its end may miss it. */
const told = (value: unknown) =>
  sql`case when bool_or(${value} is null and ${runSteps.status} = 'succeeded') then null else sum(${value}) end`.mapWith(
    number,
  )

function byRun<Row extends { runId: string }>(rows: readonly Row[]): (runId: string) => Row[] {
  const found = new Map<string, Row[]>()
  for (const row of rows) {
    const others = found.get(row.runId)
    if (others) others.push(row)
    else found.set(row.runId, [row])
  }
  return (runId) => found.get(runId) ?? []
}

/** The runs of a project that ended in a time span, the newest first. A try of a benchmark is not work. */
export async function factsOf(db: Db, projectId: string, from: Date, to: Date): Promise<RunFacts[]> {
  const chosen = and(
    eq(runs.projectId, projectId),
    eq(runs.purpose, 'work'),
    inArray(runs.status, [...ENDED]),
    gte(runs.finishedAt, from),
    lte(runs.finishedAt, to),
  )
  const ids = db.select({ id: runs.id }).from(runs).where(chosen)
  const own = isNull(runSteps.takenFromRunId)
  const [found, retries, work, verdicts, waits, tests, trees, deleted, problems] = await Promise.all([
    db
      .select({
        id: runs.id,
        status: runs.status,
        workflowName: runs.workflowName,
        harness: runs.harness,
        model: runs.model,
        startedAt: runs.startedAt,
        finishedAt: runs.finishedAt,
        parentRunId: runs.parentRunId,
      })
      .from(runs)
      .where(chosen)
      .orderBy(desc(runs.finishedAt), desc(runs.id)),
    db
      .select({ runId: sql<string>`${runs.parentRunId}`, times: sql<number>`count(*)::int` })
      .from(runs)
      // Nobody began a run that expired.
      .where(and(inArray(runs.parentRunId, ids), ne(runs.status, 'expired')))
      .groupBy(runs.parentRunId),
    db
      .select({
        runId: runSteps.runId,
        agentSlug: runSteps.agentSlug,
        agentVersion: runSteps.agentVersion,
        harness: runSteps.harness,
        model: runSteps.model,
        toolCalls: told(runSteps.toolCalls),
        // Steps from before missing numbers were kept as missing have a zero. No model answers for nothing.
        tokens: told(sql`nullif(${runSteps.tokensIn} + ${runSteps.tokensOut}, 0)`),
      })
      .from(runSteps)
      .where(and(inArray(runSteps.runId, ids), eq(runSteps.kind, 'agent'), own))
      .groupBy(runSteps.runId, runSteps.agentSlug, runSteps.agentVersion, runSteps.harness, runSteps.model),
    db
      .select({
        runId: runSteps.runId,
        gatesPassed: sql<number>`(count(*) filter (where ${runSteps.gatePass}))::int`,
        failedAt: sql<number[] | null>`array_agg(${runSteps.seq}) filter (where not ${runSteps.gatePass})`,
        lastWorkAt: sql<number | null>`max(${runSteps.seq}) filter (where ${runSteps.kind} = 'agent')`,
        sentBack: sql<number>`(count(*) filter (where ${runSteps.approval} ->> 'approved' = 'false'))::int`,
        isRepeated: sql<boolean>`count(*) > count(distinct ${runSteps.nodeId})`,
      })
      .from(runSteps)
      .where(and(inArray(runSteps.runId, ids), own))
      .groupBy(runSteps.runId),
    db
      .select({ runId: runEvents.runId, type: runEvents.type, stepId: runEvents.stepId, at: runEvents.at })
      .from(runEvents)
      // In the words of the index, or the database reads everything that happened in the runs.
      .where(and(inArray(runEvents.runId, ids), sql`${runEvents.type} in ('approval.requested', 'approval.decided')`))
      .orderBy(asc(runEvents.runId), asc(runEvents.seq)),
    db
      .select({
        runId: testRuns.runId,
        name: testRuns.name,
        passed: testRuns.passed,
        failed: testRuns.failed,
        skipped: testRuns.skipped,
        broken: testRuns.broken,
        exitCode: testRuns.exitCode,
        problem: testRuns.problem,
        isPartial: testRuns.isPartial,
        treeHash: testRuns.treeHash,
      })
      .from(testRuns)
      .where(inArray(testRuns.runId, ids))
      .orderBy(asc(testRuns.finishedAt), asc(testRuns.createdAt)),
    db
      .selectDistinctOn([stepAssignments.runId], {
        runId: stepAssignments.runId,
        treeHash: sql<string | null>`${stepAssignments.result} ->> 'treeHash'`,
      })
      .from(stepAssignments)
      .where(
        and(
          inArray(stepAssignments.runId, ids),
          eq(stepAssignments.phase, 'execute'),
          eq(stepAssignments.status, 'submitted'),
        ),
      )
      .orderBy(asc(stepAssignments.runId), desc(stepAssignments.submittedAt)),
    db
      .select({
        runId: runChanges.runId,
        paths: sql<string[]>`jsonb_path_query_array(${runChanges.files}, '$[*] ? (@.status == "deleted").path')`,
      })
      .from(runChanges)
      .where(and(inArray(runChanges.runId, ids), sql`${runChanges.files} @? '$[*] ? (@.status == "deleted")'`)),
    // The same rule finds the same thing after every step, so each rule counts once.
    db
      .select({
        runId: policyResults.runId,
        effect: sql<PolicyEffect>`${policyResults.rule} ->> 'effect'`,
        rules: sql<number>`(count(distinct ${policyResults.ruleId}) filter (where ${policyResults.outcome} = 'found'))::int`,
      })
      .from(policyResults)
      .where(inArray(policyResults.runId, ids))
      .groupBy(policyResults.runId, sql`${policyResults.rule} ->> 'effect'`),
  ])

  const [retriesOf, workOf, verdictsOf, waitsOf] = [byRun(retries), byRun(work), byRun(verdicts), byRun(waits)]
  const [testsOf, treeOf, deletedOf, problemsOf] = [byRun(tests), byRun(trees), byRun(deleted), byRun(problems)]
  return found.map(({ parentRunId, finishedAt, ...run }) => {
    const ended = finishedAt!
    const [verdict] = verdictsOf(run.id)
    const failedAt = verdict?.failedAt ?? []
    const ran = testsOf(run.id)
    const checked = problemsOf(run.id)
    const rules = (effect: PolicyEffect) => checked.find((one) => one.effect === effect)?.rules ?? 0
    return {
      ...run,
      finishedAt: ended,
      waitedMs: waitedIn(waitsOf(run.id), ended),
      isRetry: parentRunId !== null,
      retries: retriesOf(run.id)[0]?.times ?? 0,
      gatesPassed: verdict?.gatesPassed ?? 0,
      gatesFailed: failedAt.length,
      gatesRedone: failedAt.filter((seq) => seq < (verdict?.lastWorkAt ?? -1)).length,
      sentBack: verdict?.sentBack ?? 0,
      isRepeated: verdict?.isRepeated ?? false,
      testsGreen: testsGreenAt(ran, treeOf(run.id)[0]?.treeHash ?? null),
      hasLostTests: lostTests(ran) || (deletedOf(run.id)[0]?.paths.some(isTestFile) ?? false),
      work: workOf(run.id),
      problems:
        checked.length === 0 ? null : { note: rules('note'), approval: rules('approval'), block: rules('block') },
    }
  })
}
