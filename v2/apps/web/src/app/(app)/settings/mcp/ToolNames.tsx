// The tools of an MCP server, for people who decide whether to trust it.
import type { McpTool } from '@adlc/contracts'
import { Badge } from '../../../../components/ui/badge.tsx'

export function ToolNames({ tools }: { tools: McpTool[] }) {
  return (
    <ul className="max-h-60 space-y-2 overflow-y-auto text-xs">
      {tools.map(({ name, label, description, readOnly, isNew }) => (
        <li key={name} className="break-words">
          <span className="flex flex-wrap items-center gap-2">
            <span className="font-medium">{label}</span>
            <span className="text-muted-foreground">{readOnly ? 'reads' : 'can change something'}</span>
            {isNew && <Badge variant="secondary">new</Badge>}
          </span>
          {description && <span className="line-clamp-2 text-muted-foreground">{description}</span>}
        </li>
      ))}
    </ul>
  )
}
