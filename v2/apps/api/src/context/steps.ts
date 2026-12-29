// The context package of a step of a run. The orchestrator says what a step wants, and the window asks for the package
// when it takes the step. Whether there is one also depends on the project, which is what this looks at.
import {
  CONTEXT_TASK_MAX,
  contextSettingsOf,
  DEFAULT_TOOL_GROUPS,
  HarnessAssignmentSchema,
  type ContextPackageWithTexts,
  type NextAssignment,
  type StepContextInput,
} from '@adlc/contracts'
import { and, eq } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../db/client.js'
import { projectRepositories, stepAssignments, stories, type projects } from '../db/schema.js'
import { HttpError, notFound } from '../errors.js'
import type { Caller } from '../projects/service.js'
import { ownRun } from '../runs/service.js'
import { makePackage, type PackageOptions } from './packages.js'
import type { ContextDeps } from './service.js'

type ProjectRow = typeof projects.$inferSelect

/** Leaves the context out for a project that does not want it, or that has no code. Else it brings the tools for it. */
export async function withContext(db: Db, project: ProjectRow, next: NextAssignment): Promise<NextAssignment> {
  if (next.status !== 'assignment' || !next.assignment.context) return next
  const { context, ...assignment } = next.assignment
  const [repository] = contextSettingsOf(project.settings).enabled
    ? await db
        .select({ id: projectRepositories.id })
        .from(projectRepositories)
        .where(eq(projectRepositories.projectId, project.id))
    : []
  if (!repository) return { status: 'assignment', assignment }
  const toolGroups = [...(assignment.toolGroups ?? DEFAULT_TOOL_GROUPS), 'context']
  return { status: 'assignment', assignment: { ...assignment, context, toolGroups } }
}

/** What the orchestrator keeps of a step. */
const PayloadSchema = z.object({
  task: z.string().catch(''),
  approvedPlan: z.string().nullish().catch(null),
  context: HarnessAssignmentSchema.shape.context.catch(undefined),
})

/** What the step is about: the story, what the step before it said, and the plan, which names the places to change. */
const taskOf = (...parts: (string | null | undefined)[]) =>
  parts
    .filter((part) => part?.trim())
    .join('\n\n')
    .slice(0, CONTEXT_TASK_MAX)

export async function packageForStep(
  { db, ai }: Pick<ContextDeps, 'db' | 'ai'>,
  { me }: Caller,
  key: string,
  runId: string,
  { clientId, assignmentId, branch, changed }: StepContextInput,
  options: PackageOptions,
): Promise<ContextPackageWithTexts> {
  const {
    access: { project },
    run,
  } = await ownRun(db, me, key, runId)
  if (run.clientId !== clientId) throw new HttpError(409, 'other_window', 'This run is for another VS Code window.')
  const [step] = await db
    .select()
    .from(stepAssignments)
    .where(and(eq(stepAssignments.id, assignmentId), eq(stepAssignments.runId, run.id)))
  if (!step) throw notFound('There is no such assignment.')
  if (step.status === 'submitted' || step.status === 'cancelled') {
    throw new HttpError(409, 'step_ended', 'This step is over.')
  }
  const { task, approvedPlan, context } = PayloadSchema.parse(step.payload)
  if (!context || !contextSettingsOf(project.settings).enabled) {
    throw new HttpError(409, 'context_off', 'This step gets no context.')
  }
  const [story] = run.storyId
    ? await db.select({ title: stories.title }).from(stories).where(eq(stories.id, run.storyId))
    : []
  return makePackage(
    db,
    ai,
    project,
    {
      task: taskOf(story?.title, task, approvedPlan),
      purpose: context.purpose,
      branch: branch ?? null,
      ...(context.budget === null ? {} : { budget: context.budget }),
      storyId: run.storyId,
      ...(context.purpose === 'review' && changed ? { changed } : {}),
      run: { runId: run.id, stepId: step.stepId },
      userId: me.user.id,
    },
    options,
  )
}
