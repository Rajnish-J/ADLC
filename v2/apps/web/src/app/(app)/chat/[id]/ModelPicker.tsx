'use client'
// Picks the model of a chat. It opens a list by provider that can be searched, with what each model is good at.
import type { AiModels } from '@adlc/contracts'
import { Combobox } from '@base-ui/react/combobox'
import { CheckIcon, ChevronDownIcon, Search } from 'lucide-react'
import { useMemo } from 'react'
import { Label } from '../../../../components/ui/label.tsx'
import { groupsOf, isMatch, nameOf, pricesFrom, problemWith, type ModelGroup, type ModelOption } from '../models.ts'

interface ModelPickerProps {
  ai: AiModels
  value: string | null
  disabled: boolean
  onChange: (model: string | null) => void
}

const ID = 'chat-model'

export function ModelPicker({ ai, value, disabled, onChange }: ModelPickerProps) {
  const groups = useMemo(() => groupsOf(ai), [ai])
  const options = groups.flatMap(({ items }) => items)
  const providers = new Map(groups.flatMap((group) => group.items.map((item) => [item, group.value])))
  const picked = options.find(({ id }) => id === value) ?? null
  const checked = pricesFrom(ai)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={ID}>Model</Label>
      <Combobox.Root
        items={groups}
        value={picked}
        onValueChange={(option) => option && onChange(option.id)}
        isItemEqualToValue={(a, b) => a.id === b.id}
        itemToStringLabel={({ label }) => label}
        filter={(option, query) => isMatch(option, providers.get(option) ?? '', query)}
        disabled={disabled}
      >
        <Combobox.Trigger
          id={ID}
          aria-invalid={problemWith(ai, value) !== null || undefined}
          className="flex h-8 w-44 items-center justify-between gap-1.5 rounded-lg border border-input bg-transparent pr-2 pl-2.5 text-sm outline-none select-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50 aria-invalid:border-destructive dark:bg-input/30 dark:hover:bg-input/50"
        >
          <span className="min-w-0 truncate">{picked?.label ?? (value === null ? 'Pick a model' : nameOf(value))}</span>
          <ChevronDownIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        </Combobox.Trigger>
        <Combobox.Portal>
          <Combobox.Positioner sideOffset={4} align="start" className="isolate z-50 outline-none">
            <Combobox.Popup
              aria-label="Models"
              className="flex max-h-[min(26rem,var(--available-height))] w-[min(24rem,var(--available-width))] flex-col rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 outline-none data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0"
            >
              <div className="flex shrink-0 items-center gap-2 border-b px-3">
                <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <Combobox.Input
                  aria-label="Search models"
                  placeholder="Search models"
                  className="h-10 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground md:text-sm"
                />
              </div>
              <Combobox.Empty>
                <p className="p-3 text-sm text-muted-foreground">No model matches.</p>
              </Combobox.Empty>
              <Combobox.List className="min-h-0 scroll-py-8 overflow-y-auto overscroll-contain p-1 outline-none data-empty:p-0">
                {(group: ModelGroup) => (
                  <Combobox.Group key={group.value} items={group.items}>
                    <Combobox.GroupLabel className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground">
                      {group.value}
                    </Combobox.GroupLabel>
                    <Combobox.Collection>
                      {(option: ModelOption) => <Option key={option.id ?? ''} option={option} />}
                    </Combobox.Collection>
                  </Combobox.Group>
                )}
              </Combobox.List>
              {checked && (
                <p className="shrink-0 border-t px-3 py-2 text-xs text-muted-foreground">
                  Prices in US dollars for a million tokens, as of {checked}.
                </p>
              )}
            </Combobox.Popup>
          </Combobox.Positioner>
        </Combobox.Portal>
      </Combobox.Root>
    </div>
  )
}

function Option({ option }: { option: ModelOption }) {
  const { label, description, facts, problem } = option
  return (
    <Combobox.Item
      value={option}
      disabled={problem !== null}
      className="relative cursor-default rounded-md py-1.5 pr-8 pl-2 text-sm outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
    >
      <span className={`block break-words ${problem ? 'text-muted-foreground' : 'font-medium'}`}>{label}</span>
      {description && <span className="block text-xs text-muted-foreground">{description}</span>}
      {facts.length > 0 && <span className="block text-xs text-muted-foreground tabular-nums">{facts.join(', ')}</span>}
      {problem && <span className="block text-xs text-destructive">{problem}</span>}
      <Combobox.ItemIndicator className="absolute top-2 right-2">
        <CheckIcon aria-hidden className="size-4" />
      </Combobox.ItemIndicator>
    </Combobox.Item>
  )
}
