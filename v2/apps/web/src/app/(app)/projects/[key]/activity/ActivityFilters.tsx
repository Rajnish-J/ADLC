'use client'
// The filters of the activity. They live in the address, so Back works and a filtered list can be linked.
import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { SearchSelect, type SearchItem } from '../../../../../components/SearchSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import {
  actionChoices,
  isFiltered,
  kindChoices,
  pageQuery,
  withKind,
  type ActivityFilter,
  type ActivityView,
} from './activity.ts'

interface ActivityFiltersProps {
  projectKey: string
  view: ActivityView
  filter: ActivityFilter
  /** Everyone who can be picked, by user id. */
  people: SearchItem[]
}

export function ActivityFilters({ projectKey, view, filter, people }: ActivityFiltersProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const apply = (next: ActivityFilter) =>
    startTransition(() => router.push(`/projects/${projectKey}/activity${pageQuery(view, next)}`, { scroll: false }))
  const { actorId } = filter
  const person = actorId
    ? (people.find(({ value }) => value === actorId) ?? { value: actorId, label: 'A removed user' })
    : null

  return (
    <div role="group" aria-label="Filters" aria-busy={busy} className="flex flex-wrap items-end gap-4">
      <div className="w-full space-y-2 sm:w-64">
        <Label htmlFor="activity-person">Person</Label>
        <SearchSelect
          id="activity-person"
          what="person"
          items={people}
          value={person}
          onChange={(item) => apply({ ...filter, actorId: item?.value ?? null })}
          placeholder="Everyone"
          empty="Nobody found."
        />
      </div>
      <ChoiceSelect
        id="activity-kind"
        label="Changes to"
        choices={kindChoices(filter)}
        value={filter.targetType}
        onChange={(targetType) => apply(withKind(filter, targetType))}
      />
      <ChoiceSelect
        id="activity-action"
        label="Action"
        choices={actionChoices(filter)}
        value={filter.action}
        onChange={(action) => apply({ ...filter, action })}
      />
      {isFiltered(filter) && (
        <Button variant="ghost" onClick={() => apply({ actorId: null, targetType: null, action: null })}>
          Clear filters
        </Button>
      )}
    </div>
  )
}
