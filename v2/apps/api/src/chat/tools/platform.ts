// The tools of the platform for what belongs to the team, and who can use them. The services check every permission again.
import { actorFor, can, type ChatToolInfo, type Me } from '@adlc/contracts'
import type { ProjectAccess } from '../../auth/access.js'
import type { Switches } from '../../tools/switches.js'
import { activityTools } from './activity.js'
import { catalogTools } from './catalog.js'
import { projectTools } from './projects.js'
import { storyTools } from './stories.js'
import type { ChatTool } from './tool.js'

/** By their names. An assistant has some of them, and a person can attach others to a chat. */
export const PLATFORM_TOOLS: ReadonlyMap<string, ChatTool> = new Map(
  [...projectTools, ...catalogTools, ...storyTools, ...activityTools].map((tool): [string, ChatTool] => [
    tool.name,
    tool,
  ]),
)

/** Why the person cannot use a tool, or null when they can. */
export function refusal(tool: ChatTool, me: Me, access: ProjectAccess | null, switches: Switches): string | null {
  const problem = switches.problem(tool)
  if (problem) return problem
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

export function offer(tool: ChatTool, me: Me, access: ProjectAccess | null, switches: Switches): OfferedTool {
  const reason = refusal(tool, me, access, switches)
  const { name, label } = tool
  return { tool, info: { name, label, access: tool.access, available: reason === null, reason } }
}
