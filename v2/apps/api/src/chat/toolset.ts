// Which tools an assistant gets for one person in one project. The services check every permission again.
import { actorFor, can, type ChatToolInfo, type Me } from '@adlc/contracts'
import type { ProjectAccess } from '../auth/access.js'
import type { Assistant } from './assistants.js'
import { activityTools } from './tools/activity.js'
import { catalogTools } from './tools/catalog.js'
import { draftTool } from './tools/draft.js'
import { ownTools } from './tools/own.js'
import { projectTools } from './tools/projects.js'
import { storyTools } from './tools/stories.js'
import type { ChatTool } from './tools/tool.js'

const TOOLS = new Map(
  [...projectTools, ...catalogTools, ...storyTools, ...activityTools].map((tool): [string, ChatTool] => [
    tool.name,
    tool,
  ]),
)

/** The tools of an assistant, before anyone's permissions. A name that does not exist is a mistake in the code. */
export function toolsOf({ name, tools, draft }: Assistant): ChatTool[] {
  const found = tools.map((tool) => {
    const known = TOOLS.get(tool)
    if (!known) throw new Error(`The assistant ${name} has an unknown tool: ${tool}`)
    return known
  })
  return draft ? [...found, draftTool(draft)] : found
}

/** Why the person cannot use a tool, or null when they can. */
function refusal(tool: ChatTool, me: Me, access: ProjectAccess | null): string | null {
  if (tool.needsProject && !access) return 'Pick a project first.'
  if (!tool.permission) return null
  const actor = access?.actor ?? actorFor(me.user)
  // Something that must be the person's own is checked by the service, which knows what the call is about.
  if (can(actor, tool.permission, { ownerId: me.user.id })) return null
  return tool.needsProject ? 'Your role in this project does not allow it.' : 'Only an organization admin can do this.'
}

export interface OfferedTool {
  tool: ChatTool
  info: ChatToolInfo
}

function offer(tool: ChatTool, me: Me, access: ProjectAccess | null): OfferedTool {
  const reason = refusal(tool, me, access)
  const { name, label } = tool
  return { tool, info: { name, label, access: tool.access, available: reason === null, reason } }
}

/** The tools of the assistant itself, for what belongs to the team. */
export const toolsFor = (assistant: Assistant, me: Me, access: ProjectAccess | null): OfferedTool[] =>
  toolsOf(assistant).map((tool) => offer(tool, me, access))

/** All tools of a chat: also those that every assistant has, for what belongs to the person alone. */
export const chatToolsFor = (assistant: Assistant, me: Me, access: ProjectAccess | null): OfferedTool[] => [
  ...toolsFor(assistant, me, access),
  ...ownTools.map((tool) => offer(tool, me, access)),
]
