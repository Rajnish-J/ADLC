import type { ChatAssistantInfo, ChatToolAccess } from '@adlc/contracts'
import { Checkbox } from '../../../../components/ui/checkbox.tsx'
import { Label } from '../../../../components/ui/label.tsx'

const ACCESS: Record<ChatToolAccess, string> = {
  read: 'looks up',
  draft: 'writes the draft',
  remember: 'only for you',
  write: 'asks you first',
}

interface ToolListProps {
  assistant: ChatAssistantInfo
  /** Whether only the tools that a message needs are offered. */
  select: boolean
  disabled: boolean
  onSelect: (select: boolean) => void
}

/** What the assistant can do here, and why it cannot do the rest. */
export function ToolList({ assistant, select, disabled, onSelect }: ToolListProps) {
  const usable = assistant.tools.filter(({ available }) => available).length
  return (
    <details className="text-xs">
      <summary className="w-fit cursor-pointer rounded-sm text-muted-foreground outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
        {usable} of {assistant.tools.length} tools available
      </summary>
      <Label className="mt-2 text-xs font-normal">
        <Checkbox checked={select} disabled={disabled} onCheckedChange={onSelect} />
        With many tools, pick those that a message needs
      </Label>
      <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto">
        {assistant.tools.map(({ name, label, access, available, reason }) => (
          <li key={name} className={available ? '' : 'text-muted-foreground'}>
            {label}: {available ? ACCESS[access] : (reason ?? 'not available')}
          </li>
        ))}
      </ul>
    </details>
  )
}
