'use client'
// The filters of the recordings. They live in the address, so Back works and a filtered list can be linked.
import type { RunStatus } from '@adlc/contracts'
import { useRouter } from 'next/navigation.js'
import { useTransition, type FormEvent } from 'react'
import { ChoiceSelect } from '../../../../../components/ChoiceSelect.tsx'
import { SearchSelect } from '../../../../../components/SearchSelect.tsx'
import { Button } from '../../../../../components/ui/button.tsx'
import { Checkbox } from '../../../../../components/ui/checkbox.tsx'
import { Input } from '../../../../../components/ui/input.tsx'
import { Label } from '../../../../../components/ui/label.tsx'
import {
  agentChoices,
  isFiltered,
  listHref,
  NO_FILTER,
  RESULT_CHOICES,
  workflowChoices,
  type RecordingFilter,
} from './recordings.ts'

interface RecordingFiltersProps {
  projectKey: string
  filter: RecordingFilter
  stories: { number: number; key: string; title: string }[]
  /** The names of all workflows that ran. */
  workflows: string[]
}

export function RecordingFilters({ projectKey, filter, stories, workflows }: RecordingFiltersProps) {
  const router = useRouter()
  const [busy, startTransition] = useTransition()
  const apply = (change: Partial<RecordingFilter>) =>
    startTransition(() => router.push(listHref(projectKey, { ...filter, ...change }), { scroll: false }))
  const items = stories.map(({ number, key, title }) => ({ value: String(number), label: `${key} ${title}` }))

  function findFile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    apply({ file: String(new FormData(event.currentTarget).get('file')).trim() || null })
  }

  return (
    <div role="group" aria-label="Filters" aria-busy={busy} className="flex flex-wrap items-end gap-4">
      <div className="flex w-full flex-col gap-2 sm:w-64">
        <Label htmlFor="recording-story">Story</Label>
        <SearchSelect
          id="recording-story"
          what="story"
          items={items}
          value={items.find(({ value }) => value === String(filter.story)) ?? null}
          onChange={(item) => apply({ story: item ? Number(item.value) : null })}
          placeholder="Any story"
          empty="No story matches."
        />
      </div>
      <ChoiceSelect<RunStatus>
        id="recording-result"
        label="Result"
        choices={RESULT_CHOICES}
        value={filter.result}
        onChange={(result) => apply({ result })}
      />
      <ChoiceSelect
        id="recording-agent"
        label="Agent"
        choices={agentChoices(filter.agent)}
        value={filter.agent}
        onChange={(agent) => apply({ agent })}
      />
      <ChoiceSelect
        id="recording-workflow"
        label="Workflow"
        choices={workflowChoices(workflows)}
        value={filter.workflow}
        onChange={(workflow) => apply({ workflow })}
      />
      <form onSubmit={findFile} className="flex w-full flex-col gap-2 sm:w-56">
        <Label htmlFor="recording-file">Changed file</Label>
        {/* A new key takes over the text of the address, for example after Back. */}
        <Input
          key={filter.file}
          id="recording-file"
          name="file"
          type="search"
          maxLength={1_000}
          placeholder="payments/retry.ts"
          defaultValue={filter.file ?? ''}
        />
      </form>
      <Label className="h-8 font-normal">
        <Checkbox
          checked={filter.failedCommand === true}
          onCheckedChange={(checked) => apply({ failedCommand: checked || null })}
        />
        A command failed
      </Label>
      {isFiltered(filter) && (
        <Button variant="ghost" onClick={() => apply(NO_FILTER)}>
          Clear filters
        </Button>
      )}
    </div>
  )
}
