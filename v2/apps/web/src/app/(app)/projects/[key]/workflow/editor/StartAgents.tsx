'use client'
// For a new workflow: the agents to start with, in the order in which they are chosen.
import { useState } from 'react'
import { Button } from '../../../../../../components/ui/button.tsx'
import type { AgentChoice } from '../../../../../../components/workflow/editor.ts'
import { Pills } from './Inspector.tsx'

interface StartAgentsProps {
  agents: readonly AgentChoice[]
  onStart: (agents: AgentChoice[]) => void
}

export function StartAgents({ agents, onStart }: StartAgentsProps) {
  const [chosen, setChosen] = useState<string[]>([])
  // The same agent can be there twice: of the project, and the one it came from.
  const bySlug = new Map(agents.filter(({ enabled }) => enabled).map((agent) => [agent.slug, agent]))
  if (bySlug.size === 0) return null
  return (
    <section aria-label="Start with agents" className="space-y-3 rounded-xl bg-card p-4 ring-1 ring-foreground/10">
      <div className="space-y-1">
        <h3 className="text-base font-medium">Start with agents</h3>
        <p className="text-sm text-muted-foreground">
          Choose who works on it, in order. Or add the steps yourself below.
        </p>
      </div>
      <Pills
        choices={[...bySlug.values()].map(({ slug, name }) => ({
          value: slug,
          label: chosen.includes(slug) ? `${chosen.indexOf(slug) + 1}. ${name}` : name,
        }))}
        chosen={chosen}
        onToggle={(slug) =>
          setChosen((now) => (now.includes(slug) ? now.filter((one) => one !== slug) : [...now, slug]))
        }
      />
      <Button
        variant="outline"
        disabled={chosen.length === 0}
        onClick={() => onStart(chosen.flatMap((slug) => bySlug.get(slug) ?? []))}
      >
        Add these steps
      </Button>
    </section>
  )
}
