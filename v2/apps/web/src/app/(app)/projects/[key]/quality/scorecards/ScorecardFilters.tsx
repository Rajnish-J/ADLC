'use client'
// The time span, and what the columns are. They live in the address, so Back works and a scorecard can be linked.
import { SCORECARD_DAYS, type ScorecardGroup, type ScorecardQuery } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { useTransition, type ReactNode } from 'react'
import { ChoiceSelect, type Choice } from '../../../../../../components/ChoiceSelect.tsx'
import { DAYS_CHOICES, GROUP_CHOICES, measureHref, scorecardsHref } from '../quality.ts'
import type { MeasureFilter } from '../quality.ts'
import type { QualityMeasure } from '@adlc/contracts'

interface ScorecardFiltersProps {
  projectKey: string
  query: ScorecardQuery
  /** On the page of one measure: which one, and whose. */
  of?: { measure: QualityMeasure; value: string | null; choices: Choice[] }
  children?: ReactNode
}

export function ScorecardFilters({ projectKey, query, of, children }: ScorecardFiltersProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const apply = (change: Partial<MeasureFilter>) => {
    const next = { ...query, of: of?.value ?? null, ...change }
    const href = of ? measureHref(projectKey, of.measure, next) : scorecardsHref(projectKey, next)
    startTransition(() => router.push(href, { scroll: false }))
  }
  return (
    <div role="group" aria-label="Filters" aria-busy={busy} className="flex flex-wrap items-end gap-4">
      <ChoiceSelect
        id="scorecard-days"
        label="Time span"
        choices={DAYS_CHOICES}
        value={String(query.days)}
        onChange={(value) => apply({ days: SCORECARD_DAYS.find((days) => String(days) === value) ?? query.days })}
      />
      <ChoiceSelect<ScorecardGroup>
        id="scorecard-by"
        label="Compare"
        choices={GROUP_CHOICES}
        value={query.by}
        // The name of a row means nothing among other rows.
        onChange={(by) => apply({ by: by ?? query.by, of: null })}
      />
      {of && (
        <ChoiceSelect
          id="scorecard-of"
          label="Show"
          choices={of.choices}
          value={of.value}
          onChange={(value) => apply({ of: value })}
          className="w-56 max-w-full"
        />
      )}
      {children && <div className="ml-auto">{children}</div>}
    </div>
  )
}
