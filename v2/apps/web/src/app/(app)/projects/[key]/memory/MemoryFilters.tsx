'use client'
// The search and filters of the memory. They live in the address, so Back works and a filtered list can be linked.
import { Search } from 'lucide-react'
import { useRouter } from 'next/navigation.js'
import { useTransition, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import { queryOf } from '../../../../../lib/forms.ts'
import { isFiltered, KIND_CHOICES, NO_FILTER, SCOPE_CHOICES, STATUS_CHOICES, type MemoryFilter } from './memory.ts'

export function MemoryFilters({ projectKey, filter }: { projectKey: string; filter: MemoryFilter }) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const apply = (change: Partial<MemoryFilter>) =>
    startTransition(() =>
      router.push(`/projects/${projectKey}/memory${queryOf({ ...filter, ...change })}`, { scroll: false }),
    )

  function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    apply({ q: String(new FormData(event.currentTarget).get('q')).trim() || null })
  }

  return (
    <div
      role="group"
      aria-label="Filters"
      aria-busy={busy}
      className="grid w-full grid-cols-2 items-end gap-4 sm:flex sm:w-auto sm:flex-wrap"
    >
      <form role="search" onSubmit={search} className="col-span-2 space-y-2 sm:w-72">
        <Label htmlFor="memory-search">Search</Label>
        <div className="flex gap-2">
          {/* A new key takes over the text of the address, for example after Back. */}
          <Input
            key={filter.q}
            id="memory-search"
            name="q"
            type="search"
            maxLength={1_000}
            placeholder="How do we store money?"
            defaultValue={filter.q ?? ''}
          />
          <Button type="submit" variant="outline" size="icon" aria-label="Search" title="Search">
            <Search aria-hidden />
          </Button>
        </div>
      </form>
      <ChoiceSelect
        id="memory-scope"
        label="Scope"
        className="w-full sm:w-44"
        choices={SCOPE_CHOICES}
        value={filter.scope}
        onChange={(scope) => apply({ scope })}
      />
      <ChoiceSelect
        id="memory-kind"
        label="Kind"
        className="w-full sm:w-44"
        choices={KIND_CHOICES}
        value={filter.kind}
        onChange={(kind) => apply({ kind })}
      />
      <div className="col-span-2">
        <ChoiceSelect
          id="memory-status"
          label="Status"
          className="w-full sm:w-52"
          choices={STATUS_CHOICES}
          value={filter.status}
          onChange={(status) => apply({ status })}
        />
      </div>
      {isFiltered(filter) && (
        <Button variant="ghost" onClick={() => apply(NO_FILTER)}>
          Clear filters
        </Button>
      )}
    </div>
  )
}
