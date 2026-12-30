'use client'
// From a mistake to what prevents it: a memory item, or better instructions for the agent.
import type { Actor, RunPattern } from '@adlc/contracts'
import Link from 'next/link.js'
import { FormDialog } from '../../../../../components/FormDialog.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { writableScopes, writableStories, type StoryRef } from '../memory/memory.ts'
import { MemoryForm } from '../memory/MemoryFormDialog.tsx'
import { draftOf } from './patterns.ts'

/** What the page has to know to offer it. */
export interface PatternHelp {
  actor: Actor
  stories: StoryRef[]
  /** The id of each agent of the project, by its name in runs. */
  agents: Record<string, string>
}

interface PatternActionsProps extends PatternHelp {
  projectKey: string
  pattern: Pick<RunPattern, 'kind' | 'subject' | 'text'>
  agentSlugs: readonly string[]
  /** The story of the run, when the mistake is from one run. */
  storyId?: string | null
}

export function PatternActions(props: PatternActionsProps) {
  const { projectKey, actor, stories, agents, pattern, agentSlugs, storyId = null } = props
  // The project may have deleted an agent that worked in an old run.
  const known = agentSlugs.filter((slug) => Object.hasOwn(agents, slug))
  const mayWrite = writableScopes(actor, stories).length > 0
  const story = writableStories(actor, stories).find(({ id }) => id === storyId)
  if (!mayWrite && known.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {mayWrite && (
        <FormDialog
          trigger={
            <Button variant="outline" size="sm">
              Add to memory
            </Button>
          }
          title="Add to memory"
          description="Agents get it in later runs. Say what they should do instead."
        >
          {(close) => (
            <MemoryForm
              projectKey={projectKey}
              actor={actor}
              stories={stories}
              draft={{ ...draftOf(pattern), storyId: story?.id ?? null }}
              onDone={close}
            />
          )}
        </FormDialog>
      )}
      {known.map((slug) => (
        <Button
          key={slug}
          variant="outline"
          size="sm"
          nativeButton={false}
          render={<Link href={`/projects/${projectKey}/agents/${agents[slug]}`} />}
        >
          Instructions of {slug}
        </Button>
      ))}
    </div>
  )
}
