'use client'
// The filters of the agents and skills. They live in the address, so Back works and a filtered list can be linked.
import { useRouter } from 'next/navigation.js'
import { useTransition } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { queryOf } from '../../../../../lib/forms.ts'
import { SOURCE_CHOICES, STATE_CHOICES, type CatalogFilter, type CatalogKind } from './catalog.ts'

interface CatalogFiltersProps {
  projectKey: string
  kind: CatalogKind
  filter: CatalogFilter
  /** The stages of the agents. */
  stages?: readonly string[]
}

export function CatalogFilters({ projectKey, kind, filter, stages = [] }: CatalogFiltersProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const apply = (change: Partial<CatalogFilter>) =>
    startTransition(() =>
      router.push(`/projects/${projectKey}/${kind}s${queryOf({ ...filter, ...change })}`, { scroll: false }),
    )
  return (
    <div
      role="group"
      aria-label="Filters"
      aria-busy={busy}
      className="grid w-full grid-cols-2 items-end gap-4 sm:flex sm:w-auto sm:flex-wrap"
    >
      <ChoiceSelect
        id="catalog-source"
        label="Source"
        className="w-full sm:w-44"
        choices={SOURCE_CHOICES}
        value={filter.source}
        onChange={(source) => apply({ source })}
      />
      {kind === 'agent' && (
        <>
          <ChoiceSelect
            id="catalog-stage"
            label="Stage"
            className="w-full sm:w-44"
            choices={[{ value: null, label: 'Any stage' }, ...stages.map((value) => ({ value, label: value }))]}
            value={filter.stage}
            onChange={(stage) => apply({ stage })}
          />
          <ChoiceSelect
            id="catalog-state"
            label="State"
            className="w-full sm:w-44"
            choices={STATE_CHOICES}
            value={filter.state}
            onChange={(state) => apply({ state })}
          />
        </>
      )}
      {Object.values(filter).some((value) => value !== null) && (
        <Button variant="ghost" onClick={() => apply({ source: null, stage: null, state: null })}>
          Clear filters
        </Button>
      )}
    </div>
  )
}
