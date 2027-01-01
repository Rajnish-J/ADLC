// A chat without a project, or with the wrong one: an assistant can propose a new project, or to move the chat to one that
// exists. The person decides on both. Nothing here creates a project: that is the draft, which the person submits.
import { CreateProjectInputSchema } from '@adlc/contracts'
import { z } from 'zod'
import { HttpError } from '../../errors.js'
import { getProject } from '../../projects/service.js'
import { getSession, updateSession } from '../store.js'
import { draftTool } from './draft.js'
import type { ChatTool, ToolContext } from './tool.js'

const moveInput = z.strictObject({
  project: z.string().trim().min(1).max(20).describe('The key of the project, from list_projects.'),
  reason: z.string().trim().min(1).max(300).describe('Why the chat belongs there, in one sentence for the person.'),
})
type Move = z.output<typeof moveInput>

/** The project that the chat would move to. The service refuses one that the person cannot see. */
async function targetOf({ deps, caller, sessionId }: ToolContext, { project }: Move) {
  const { projectId } = await getSession(deps.db, caller.me, sessionId)
  const target = (await getProject(deps.db, caller.me, project)).project
  if (target.id === projectId) throw new HttpError(409, 'already_there', `The chat is about ${target.key} already.`)
  return target
}

const move: ChatTool = {
  name: 'move_chat',
  label: 'Move this chat to a project',
  access: 'write',
  needsProject: false,
  description:
    'Proposes to move this chat to a project that exists, so that the chat is about it. The person decides on a card. Use it when the conversation clearly belongs to one project and the chat is not about it. Do not propose it again when they said no.',
  input: moveInput,
  async cardLabel(context, input: Move) {
    const { key, name } = await targetOf(context, input)
    return `Move this chat to ${key} ${name}`
  },
  async run(context, input: Move) {
    const { id, key, name } = await targetOf(context, input)
    await updateSession(context.deps.db, context.caller.me, context.sessionId, { projectId: id })
    return { movedTo: { key, name } }
  },
}

const draftProject = draftTool('project')

export const PROPOSE_PROJECT = 'propose_project'

const proposeProject: ChatTool = {
  ...draftProject,
  name: PROPOSE_PROJECT,
  label: 'Propose a new project',
  description:
    'Prepares a new project for an idea of the person, as a draft that they check and submit. Nothing is created before that, and then this chat moves to the new project. Only for a chat without a project. Call it once for an idea, and again only to change the draft. When a project for it exists already, use move_chat.',
  input: z.strictObject({ data: z.record(z.string(), z.unknown()) }),
  shownInput: z.strictObject({ data: CreateProjectInputSchema }),
  async run(context, input: never) {
    const { projectId } = await getSession(context.deps.db, context.caller.me, context.sessionId)
    if (projectId) throw new HttpError(409, 'has_project', 'This chat is about a project already.')
    return draftProject.run(context, input)
  },
}

export const projectChatTools: readonly ChatTool[] = [move, proposeProject]
