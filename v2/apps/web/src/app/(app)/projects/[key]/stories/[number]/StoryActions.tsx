'use client'
import type { Actor, Story } from '@adlc/contracts'
import { Button } from '../../../../../../components/ui/button.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { actionsFor } from './story.ts'

/** One button per move the person may make. */
export function StoryActions({ projectKey, actor, story }: { projectKey: string; actor: Actor; story: Story }) {
  const { busy, run } = useApiAction()
  return actionsFor(actor, story).map(({ label, path, body, forward }) => (
    <Button
      key={label}
      variant={forward ? 'default' : 'outline'}
      disabled={busy}
      onClick={() => run({ method: 'POST', path: `/projects/${projectKey}/stories/${story.number}${path}`, body })}
    >
      {label}
    </Button>
  ))
}
