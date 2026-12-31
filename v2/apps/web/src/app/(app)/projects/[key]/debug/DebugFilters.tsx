'use client'
// The filters of the debug sessions. They live in the address, so Back works and a filtered list can be linked.
import type { DebugSessionStatus } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { SearchSelect } from '../../../../../components/SearchSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { isFiltered, pagePath, STATUS_CHOICES, type DebugFilter } from './debug.ts'

interface DebugFiltersProps {
  projectKey: string
  filter: DebugFilter
  stories: { number: number; key: string; title: string }[]
}

export function DebugFilters({ projectKey, filter, stories }: DebugFiltersProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const apply = (change: Partial<DebugFilter>) =>
    startTransition(() => router.push(pagePath(projectKey, { ...filter, ...change }), { scroll: false }))
  const items = stories.map(({ number, key, title }) => ({ value: String(number), label: `${key} ${title}` }))

  return (
    <div role="group" aria-label="Filters" aria-busy={busy} className="flex flex-wrap items-end gap-4">
      <ChoiceSelect<DebugSessionStatus>
        id="debug-status"
        label="Status"
        className="w-52"
        choices={STATUS_CHOICES}
        value={filter.status}
        onChange={(status) => apply({ status })}
      />
      <div className="flex w-full flex-col gap-2 sm:w-72">
        <Label htmlFor="debug-story">Story</Label>
        <SearchSelect
          id="debug-story"
          what="story"
          items={items}
          value={items.find(({ value }) => value === String(filter.story)) ?? null}
          onChange={(item) => apply({ story: item ? Number(item.value) : null })}
          placeholder="Any story"
          empty="No story matches."
        />
      </div>
      <Label className="h-8 font-normal">
        <Checkbox checked={filter.mine === true} onCheckedChange={(checked) => apply({ mine: checked || null })} />
        Only my runs
      </Label>
      {isFiltered(filter) && (
        <Button variant="ghost" onClick={() => apply({ status: null, story: null, mine: null, run: null })}>
          Clear filters
        </Button>
      )}
    </div>
  )
}
