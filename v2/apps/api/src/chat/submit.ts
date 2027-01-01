// Review and submit: the person turns a draft into the real thing. No tool can do this. The services check permissions
// and record the change, as they do for a route.
import { DRAFT_SCHEMAS, type ChatDraft, type DraftResult } from '@adlc/contracts'
import { chatClientOf } from '../audit/record.js'
import { findProjectById } from '../auth/access.js'
import { createAgent, createSkill, createWorkflow } from '../catalog/service.js'
import { HttpError, parse } from '../errors.js'
import { createProject, type Caller } from '../projects/service.js'
import { createStory } from '../stories/service.js'
import { createTask } from '../stories/tasks.js'
import { changeDraft, getSession, updateSession } from './store.js'
import type { ChatDeps } from './tools/tool.js'

const reasonOf = (error: unknown) => (error instanceof HttpError ? error.message : 'Something went wrong.')

/** Some stories were created before one failed. The others stay in the draft. */
class PartlySubmitted extends HttpError {
  constructor(
    message: string,
    readonly rest: Record<string, unknown>,
  ) {
    super(409, 'partly_submitted', message)
  }
}

async function projectKeyOf(deps: ChatDeps, { me }: Caller, { projectId }: ChatDraft): Promise<string> {
  const access = projectId ? await findProjectById(deps.db, me, projectId) : null
  if (!access)
    throw new HttpError(409, 'no_project', 'The project of this draft is gone. Pick a project and draft it again.')
  return access.project.key
}

async function submitStories(deps: ChatDeps, caller: Caller, projectKey: string, data: unknown): Promise<DraftResult> {
  const { stories } = parse(DRAFT_SCHEMAS.stories, data)
  const result: DraftResult = { projectKey, created: [], warnings: [] }
  for (const [i, { tasks, ...input }] of stories.entries()) {
    try {
      const story = await createStory(deps.db, caller, projectKey, input, deps.bus)
      result.created.push({ id: story.id, label: story.key })
      for (const task of tasks) {
        try {
          const values = { ...task, assigneeId: null, issue: null }
          await createTask(deps.db, caller, projectKey, String(story.number), values, deps.bus)
        } catch (error) {
          result.warnings.push(`${story.key} has no task "${task.title}". ${reasonOf(error)}`)
        }
      }
    } catch (error) {
      if (result.created.length === 0) throw error
      const created = result.created.map(({ label }) => label).join(', ')
      const message = `Created ${created}. "${input.title}" could not be created: ${reasonOf(error)} The rest is still in the draft.`
      throw new PartlySubmitted(message, { stories: stories.slice(i) })
    }
  }
  return result
}

/** A chat about no project moves to the one that came out of it. The project is there, so a failure is only a warning. */
async function moveChat({ db }: ChatDeps, { me }: Caller, sessionId: string, projectId: string): Promise<string[]> {
  try {
    if ((await getSession(db, me, sessionId)).projectId === null) await updateSession(db, me, sessionId, { projectId })
    return []
  } catch {
    return ['The chat could not be moved to the project. Pick the project below the message box.']
  }
}

async function create(deps: ChatDeps, caller: Caller, draft: ChatDraft): Promise<DraftResult> {
  const { kind, data } = draft
  if (kind === 'project') {
    const { project } = await createProject(deps.db, caller, parse(DRAFT_SCHEMAS.project, data), deps.bus)
    const warnings = await moveChat(deps, caller, draft.sessionId, project.id)
    return { projectKey: project.key, created: [{ id: project.id, label: project.key }], warnings }
  }
  const projectKey = await projectKeyOf(deps, caller, draft)
  if (kind === 'stories') return submitStories(deps, caller, projectKey, data)
  const entry =
    kind === 'workflow'
      ? await createWorkflow(deps, caller, projectKey, parse(DRAFT_SCHEMAS.workflow, data))
      : kind === 'agent'
        ? await createAgent(deps, caller, projectKey, parse(DRAFT_SCHEMAS.agent, data))
        : await createSkill(deps, caller, projectKey, parse(DRAFT_SCHEMAS.skill, data))
  return { projectKey, created: [{ id: entry.id, label: entry.name }], warnings: [] }
}

/** Creates what is in the draft, once, if it still is the version the person reviewed. */
export async function submitDraft(deps: ChatDeps, caller: Caller, id: string, version: number): Promise<ChatDraft> {
  const { db } = deps
  const { me } = caller
  const draft = await changeDraft(db, me, id, { version, from: ['open'], set: { status: 'submitting' } })
  let result: DraftResult
  try {
    if (draft.problems.length > 0) {
      throw new HttpError(400, 'invalid_request', 'The draft is not finished.', draft.problems)
    }
    result = await create(deps, { ...caller, client: chatClientOf(caller) }, draft)
  } catch (error) {
    const data = error instanceof PartlySubmitted ? { data: error.rest } : {}
    await changeDraft(db, me, id, { from: ['submitting'], set: { status: 'open', ...data } })
    throw error
  }
  return changeDraft(db, me, id, { from: ['submitting'], set: { status: 'submitted', result } })
}
