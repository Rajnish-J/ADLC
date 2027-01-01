// Which tools an assistant gets for one person in one project.
import type { Me } from '@adlc/contracts'
import type { ProjectAccess } from '../auth/access.js'
import type { Assistant } from './assistants.js'
import type { Switches } from '../tools/switches.js'
import { attachTools } from './tools/attach.js'
import { draftTool } from './tools/draft.js'
import { ownTools } from './tools/own.js'
import { offer, PLATFORM_TOOLS, type OfferedTool } from './tools/platform.js'
import type { ChatTool } from './tools/tool.js'
import { webTools } from './tools/web.js'

export type { OfferedTool } from './tools/platform.js'

/** The tools of an assistant, before anyone's permissions. A name that does not exist is a mistake in the code. */
export function toolsOf({ name, tools, draft }: Assistant): ChatTool[] {
  const found = tools.map((tool) => {
    const known = PLATFORM_TOOLS.get(tool)
    if (!known) throw new Error(`The assistant ${name} has an unknown tool: ${tool}`)
    return known
  })
  return draft ? [...found, draftTool(draft)] : found
}

/** The tools of the assistant itself, for what belongs to the team. */
export const toolsFor = (
  assistant: Assistant,
  me: Me,
  access: ProjectAccess | null,
  switches: Switches,
): OfferedTool[] => toolsOf(assistant).map((tool) => offer(tool, me, access, switches))

/** All tools of a chat: also those that every assistant has, for the person or the chat alone and for the web. */
export const chatToolsFor = (
  assistant: Assistant,
  me: Me,
  access: ProjectAccess | null,
  switches: Switches,
): OfferedTool[] => [
  ...toolsFor(assistant, me, access, switches),
  // Without web access nobody hears of these, so that nothing changes for who does not want them.
  ...[...ownTools, ...attachTools, ...(switches.web.enabled ? webTools : [])].map((tool) =>
    offer(tool, me, access, switches),
  ),
]

/** Whether every chat has it, or it is the one for the draft. Such a tool is never left out of an answer. */
export const isInEveryChat = (tool: ChatTool): boolean =>
  tool.access === 'draft' || [...ownTools, ...attachTools, ...webTools].some(({ name }) => name === tool.name)

/** A tool that a chat with this assistant can have had, also one that the person attached. */
export function findTool(assistant: Assistant, name: string): ChatTool | null {
  const own = [...toolsOf(assistant), ...ownTools, ...attachTools, ...webTools]
  return own.find((tool) => tool.name === name) ?? PLATFORM_TOOLS.get(name) ?? null
}
