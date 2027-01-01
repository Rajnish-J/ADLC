'use client'
import { CHAT_ASSISTANTS, type ToolSet, type ToolSetting, type WebAccess } from '@adlc/contracts'
import { Wrench } from 'lucide-react'
import { useState } from 'react'
import { EmptyState } from '../../../../components/EmptyState.tsx'
import { RowList } from '../../../../components/RowList.tsx'
import { Badge } from '../../../../components/ui/badge.tsx'
import { Input } from '../../../../components/ui/input.tsx'
import { Switch } from '../../../../components/ui/switch.tsx'
import { useApiAction } from '../../../../hooks/use-api-action.ts'
import { ACCESS, countText, found, whoText } from './tools.ts'
import { WebSetup } from './WebForm.tsx'

interface ToolGroupsProps {
  groups: ToolSet[]
  /** Without it the switches only show how they are. */
  mayChange: boolean
  /** Only for organization admins, who can change it. */
  web: WebAccess | null
}

export function ToolGroups({ groups, mayChange, web }: ToolGroupsProps) {
  const [search, setSearch] = useState('')
  const { busy, run } = useApiAction()
  const shown = found(groups, search)
  const flip = (name: string, group: string, tool: string | null, enabled: boolean) =>
    run({
      ...{ method: 'PATCH', path: '/tools', body: { group, tool, enabled } },
      success: `${name} is ${enabled ? 'on' : 'off'}`,
    })
  return (
    <div className="space-y-6">
      <Input
        type="search"
        aria-label="Search tools"
        placeholder="Search tools"
        className="max-w-sm"
        value={search}
        onChange={({ target }) => setSearch(target.value)}
      />
      {shown.length === 0 && (
        <EmptyState icon={Wrench} title="No tool matches">
          Try another word, or a part of it.
        </EmptyState>
      )}
      {shown.map((group) => (
        <section key={group.id} aria-labelledby={`group-${group.id}`} className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 id={`group-${group.id}`} className="text-base font-medium break-words">
                {group.name}
              </h2>
              <p className="text-xs text-muted-foreground tabular-nums">
                {group.kind === 'mcp' ? 'MCP server, ' : ''}
                {countText(groups.find(({ id }) => id === group.id)!)}
              </p>
              {group.problem && <p className="text-xs break-words text-muted-foreground">{group.problem}</p>}
            </div>
            <div className="flex items-center gap-3">
              {group.kind === 'web' && web && <WebSetup access={web} />}
              <Switch
                aria-label={`All tools of ${group.name}`}
                checked={group.enabled}
                disabled={!mayChange || busy}
                onCheckedChange={(next) => flip(group.name, group.id, null, next)}
              />
            </div>
          </div>
          {group.tools.length > 0 && (
            <RowList>
              {group.tools.map((tool) => (
                <ToolRow
                  key={tool.name}
                  tool={tool}
                  isOff={!group.enabled}
                  disabled={!mayChange || busy}
                  onFlip={(next) => flip(tool.label, group.id, tool.name, next)}
                />
              ))}
            </RowList>
          )}
        </section>
      ))}
    </div>
  )
}

interface ToolRowProps {
  tool: ToolSetting
  /** Its whole group is off. */
  isOff: boolean
  disabled: boolean
  onFlip: (enabled: boolean) => void
}

function ToolRow({ tool, isOff, disabled, onFlip }: ToolRowProps) {
  const { name, label, description, access, enabled, isNew } = tool
  return (
    <li className="flex items-start justify-between gap-3 px-3 py-2">
      <div className={`min-w-0 space-y-0.5 ${isOff || !enabled ? 'text-muted-foreground' : ''}`}>
        <p className="flex flex-wrap items-center gap-2 text-sm font-medium break-words">
          {label}
          {isNew && <Badge variant="secondary">new</Badge>}
        </p>
        <p className="text-xs break-all text-muted-foreground">
          <code>{name}</code>, {ACCESS[access]}
        </p>
        <p className="line-clamp-2 text-xs break-words text-muted-foreground">{description}</p>
        <p className="text-xs text-muted-foreground">{whoText(tool, CHAT_ASSISTANTS.length)}</p>
      </div>
      <Switch aria-label={label} checked={enabled} disabled={disabled || isOff} onCheckedChange={onFlip} />
    </li>
  )
}
