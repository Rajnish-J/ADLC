// When only some tools were picked for an answer, the model can ask for the others by their names.
import { z } from 'zod'
import { shortText } from '../select/words.js'
import type { ChatTool } from './tool.js'

export const REQUEST_TOOLS = 'request_tools'

const input = z.strictObject({
  names: z.array(z.string().max(200)).min(1).max(40).describe('The names of the tools, exactly as they are listed.'),
})

/** Only for an answer without `leftOut`. The engine reads the names of the call, and offers them from then on. */
export const requestTools = (leftOut: readonly ChatTool[]): ChatTool => ({
  name: REQUEST_TOOLS,
  label: 'Get more tools',
  access: 'read',
  needsProject: false,
  description: `Gives you tools that were left out of this answer. Use it when the ones you have cannot do what is needed. You can call them right after. Left out: ${leftOut.map(({ name }) => name).join(', ')}`,
  input,
  async run(_context, { names }: z.output<typeof input>) {
    const found = leftOut.filter(({ name }) => names.includes(name))
    return {
      nowAvailable: found.map(({ name, description }) => ({ name, description: shortText(description) })),
      unknown: names.filter((name) => !found.some((tool) => tool.name === name)),
    }
  },
})

/** The names that a call asked for. What the model wrote may be anything. */
export function requestedIn(text: string): string[] {
  try {
    const { names } = JSON.parse(text) as { names?: unknown }
    return Array.isArray(names) ? names.filter((name) => typeof name === 'string') : []
  } catch {
    return []
  }
}
