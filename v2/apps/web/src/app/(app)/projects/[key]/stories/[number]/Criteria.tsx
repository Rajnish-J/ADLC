'use client'
import type { Story } from '@adlc/contracts'
import { useOptimistic } from 'react'
import { Checkbox } from '../../../../../../components/ui/checkbox.tsx'
import { useApiAction } from '../../../../../../hooks/use-api-action.ts'
import { Part } from './Part.tsx'

/** The acceptance criteria, to tick off. Their text changes in the edit form. */
export function Criteria({ projectKey, story, canEdit }: { projectKey: string; story: Story; canEdit: boolean }) {
  const { busy, run } = useApiAction()
  const [criteria, showCriteria] = useOptimistic(story.acceptanceCriteria)
  const met = criteria.filter((criterion) => criterion.met).length

  function tick(id: string, isMet: boolean) {
    const acceptanceCriteria = criteria.map((criterion) =>
      criterion.id === id ? { ...criterion, met: isMet } : criterion,
    )
    run({
      method: 'PATCH',
      path: `/projects/${projectKey}/stories/${story.number}`,
      body: { version: story.version, acceptanceCriteria },
      optimistic: () => showCriteria(acceptanceCriteria),
    })
  }

  return (
    <Part title="Acceptance criteria" {...(criteria.length > 0 && { count: `${met} of ${criteria.length} met` })}>
      {criteria.length === 0 ? (
        <p className="text-sm text-muted-foreground">No acceptance criteria yet.</p>
      ) : (
        <ul className="space-y-2">
          {criteria.map(({ id, text, met }) => (
            <li key={id}>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={met}
                  disabled={!canEdit || busy}
                  onCheckedChange={(checked) => tick(id, checked)}
                />
                <span className="min-w-0 break-words">{text}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Part>
  )
}
