'use client'
import { useOptimistic } from 'react'
import { Switch } from '../../../../../components/ui/switch.tsx'
import { useApiAction } from '../../../../../hooks/use-api-action.ts'
import type { AgentEntry } from './catalog.ts'

interface AgentSwitchProps {
  projectKey: string
  agent: Pick<AgentEntry, 'id' | 'name' | 'enabled'>
}

/** Turns an agent on or off for the project. */
export function AgentSwitch({ projectKey, agent: { id, name, enabled } }: AgentSwitchProps) {
  const { busy, run } = useApiAction()
  const [on, show] = useOptimistic(enabled)
  return (
    <Switch
      aria-label={`Use ${name}`}
      checked={on}
      disabled={busy}
      onCheckedChange={(next) =>
        run({
          method: 'PUT',
          path: `/projects/${projectKey}/agents/${id}/enabled`,
          body: { enabled: next },
          optimistic: () => show(next),
          success: next ? `${name} is on` : `${name} is off. Workflows that use it will not start.`,
        })
      }
    />
  )
}
