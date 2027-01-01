// The tools page, without React.
import type { ChatToolAccess, ToolSet, ToolSetting } from '@adlc/contracts'

export const ACCESS: Record<ChatToolAccess, string> = {
  read: 'reads',
  draft: 'writes a draft',
  remember: 'remembers for one person',
  write: 'changes something, and asks first',
}

/** The groups with the tools that match. A group without any is left out, unless nothing is searched. */
export function found(groups: readonly ToolSet[], search: string): ToolSet[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  if (words.length === 0) return [...groups]
  return groups.flatMap((group) => {
    const tools = group.tools.filter(({ name, label, description }) => {
      const text = `${group.name} ${name} ${label} ${description}`.toLowerCase()
      return words.every((word) => text.includes(word))
    })
    return tools.length > 0 ? [{ ...group, tools }] : []
  })
}

/** Such as "24 of 25 on, 1 new". */
export function countText({ enabled, tools }: Pick<ToolSet, 'enabled' | 'tools'>): string {
  const on = enabled ? tools.filter((tool) => tool.enabled).length : 0
  const fresh = tools.filter(({ isNew }) => isNew).length
  return `${on} of ${tools.length} on${fresh > 0 ? `, ${fresh} new` : ''}`
}

/** Who has it without attaching it. */
export function whoText({ assistants }: Pick<ToolSetting, 'assistants'>, assistantCount: number): string {
  if (assistants.length === 0) return 'Only in chats that it is attached to'
  return assistants.length === assistantCount ? 'All assistants' : assistants.join(', ')
}
