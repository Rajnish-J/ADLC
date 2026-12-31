// Runs, memory and the repository of a project. Approving a step of a run is left to people, outside the chat.
import {
  CancelRunInputSchema,
  MemoryKindSchema,
  MemorySearchInputSchema,
  MemoryStatusSchema,
  RunListQuerySchema,
  StartRunInputSchema,
} from '@adlc/contracts'
import { z } from 'zod'
import { listProjectMemory, searchProjectMemory } from '../../memory/service.js'
import { getProjectRepository, listRepositoryBranches, listRepositorySyncs } from '../../repos/service.js'
import { cancelRun, getRun, listRuns, startRun } from '../../runs/service.js'
import { keyOf, projectField, readTool, writeTool } from './tool.js'

const SHOWN_RUNS = 20
const SHOWN_EVENTS = 30
const id = z.uuid()

export const activityTools = [
  readTool({
    name: 'list_runs',
    label: 'List runs',
    description: 'Lists the latest runs of a project, the newest first.',
    input: z.strictObject({
      ...projectField,
      status: RunListQuerySchema.shape.status,
      storyNumber: z.int().positive().max(999_999_999).optional(),
    }),
    run: async (context, { project, ...filter }) => {
      const query = { ...filter, limit: SHOWN_RUNS }
      return (await listRuns(context.deps.db, context.caller.me, keyOf(context, project), query)).runs
    },
  }),
  readTool({
    name: 'get_run',
    label: 'Look up a run',
    description: 'Gives a run with its steps, quality checks and latest events.',
    input: z.strictObject({ ...projectField, id }),
    run: async (context, { project, id }) => {
      const detail = await getRun(context.deps.db, context.caller.me, keyOf(context, project), id)
      const { run, steps, evaluations, events } = detail
      return { run, steps, evaluations, latestEvents: events.slice(-SHOWN_EVENTS) }
    },
  }),
  writeTool({
    name: 'start_run',
    label: 'Start a run',
    permission: 'run.start',
    description: 'Starts a workflow for a story, or for a small change described in the prompt.',
    input: StartRunInputSchema,
    run: ({ deps, caller, access }, input) => startRun(deps, caller, access.project.key, input),
  }),
  writeTool({
    name: 'cancel_run',
    label: 'Cancel a run',
    permission: 'run.cancel',
    description: 'Stops a run that is not finished.',
    input: CancelRunInputSchema.extend({ id }),
    run: ({ deps, caller, access }, { id, ...input }) => cancelRun(deps, caller, access.project.key, id, input),
  }),
  readTool({
    name: 'list_memory',
    label: 'List memory',
    description: 'Lists the latest memory of a project: decisions, conventions, learnings, notes and summaries.',
    input: z.strictObject({
      ...projectField,
      kind: MemoryKindSchema.optional(),
      status: MemoryStatusSchema.optional(),
    }),
    run: async (context, { project, ...filter }) =>
      (await listProjectMemory(context.deps.db, context.caller.me, keyOf(context, project), filter)).map(memoryItem),
  }),
  readTool({
    name: 'search_memory',
    label: 'Search memory',
    description: 'Searches the memory of a project by words and, when it is set up, by meaning.',
    input: MemorySearchInputSchema.pick({ q: true, kind: true, status: true }).extend(projectField),
    run: async (context, { project, ...input }) => {
      const { db, ai } = context.deps
      const query = { ...input, limit: 10 }
      const found = await searchProjectMemory(db, ai, context.caller.me, keyOf(context, project), query)
      return found.results.map(({ item, score, match }) => ({ ...memoryItem(item), score, match }))
    },
  }),
  readTool({
    name: 'get_repository',
    label: 'Look up the repository',
    description: 'Gives the repository linked to a project and the state of its last sync, or null.',
    input: z.strictObject(projectField),
    run: (context, { project }) => getProjectRepository(context.deps.db, context.caller.me, keyOf(context, project)),
  }),
  readTool({
    name: 'list_branches',
    label: 'List branches',
    description: 'Lists the branches of the linked repository at its last sync.',
    input: z.strictObject(projectField),
    run: (context, { project }) => listRepositoryBranches(context.deps.db, context.caller.me, keyOf(context, project)),
  }),
  readTool({
    name: 'list_syncs',
    label: 'List syncs',
    description: 'Lists the latest syncs of the linked repository and why one failed.',
    input: z.strictObject(projectField),
    run: (context, { project }) => listRepositorySyncs(context.deps.db, context.caller.me, keyOf(context, project)),
  }),
]

type Item = Awaited<ReturnType<typeof listProjectMemory>>[number]

const memoryItem = ({ id, scope, kind, status, title, content, tags, pinned, source, updatedAt }: Item) => ({
  id,
  scope,
  kind,
  status,
  title,
  content,
  tags,
  pinned,
  source,
  updatedAt,
})
