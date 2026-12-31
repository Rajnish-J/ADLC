'use client'
import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { ChoiceSelect } from '../../../components/ChoiceSelect.tsx'
import { Button } from '../../../components/ui/button.tsx'
import { Checkbox } from '../../../components/ui/checkbox.tsx'
import { Label } from '../../../components/ui/label.tsx'
import { isFiltered, NO_FILTER, PRIORITY_CHOICES, STATUS_CHOICES, workItemsHref, type WorkFilter } from './workItems.ts'

export function WorkFilters({ filter, projects }: { filter: WorkFilter; projects: string[] }) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const apply = (change: Partial<WorkFilter>) =>
    startTransition(() => router.push(workItemsHref({ ...filter, ...change }), { scroll: false }))
  return (
    <div
      role="group"
      aria-label="Filters"
      aria-busy={busy}
      className="grid grid-cols-2 items-end gap-4 sm:flex sm:flex-wrap"
    >
      <ChoiceSelect
        id="work-project"
        label="Project"
        className="w-full sm:w-44"
        choices={[{ value: null, label: 'Any project' }, ...projects.map((value) => ({ value, label: value }))]}
        value={filter.project}
        onChange={(project) => apply({ project })}
      />
      <ChoiceSelect
        id="work-status"
        label="Story status"
        className="w-full sm:w-44"
        choices={STATUS_CHOICES}
        value={filter.status}
        onChange={(status) => apply({ status })}
      />
      <ChoiceSelect
        id="work-priority"
        label="Story priority"
        className="w-full sm:w-44"
        choices={PRIORITY_CHOICES}
        value={filter.priority}
        onChange={(priority) => apply({ priority })}
      />
      <Label className="h-8">
        <Checkbox checked={!filter.done} onCheckedChange={(hide) => apply({ done: !hide })} /> Hide done
      </Label>
      {isFiltered(filter) && (
        <Button variant="ghost" onClick={() => apply({ ...NO_FILTER, done: filter.done })}>
          Clear filters
        </Button>
      )}
    </div>
  )
}
