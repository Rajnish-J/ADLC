'use client'
// Picks one of many by typing a part of its label.
import { Combobox } from '@base-ui/react/combobox'
import { CheckIcon, ChevronDownIcon, X } from 'lucide-react'
import { cn } from '../lib/utils.ts'

export interface SearchItem {
  value: string
  label: string
}

interface SearchSelectProps {
  id: string
  /** What is picked, for the buttons, such as "person". */
  what: string
  items: readonly SearchItem[]
  value: SearchItem | null
  onChange: (item: SearchItem | null) => void
  placeholder: string
  /** Shown when nothing matches. */
  empty: string
  /** Shows only so many. Left out, it shows all. */
  limit?: number
  disabled?: boolean
  invalid?: boolean
  className?: string
}

const BUTTON =
  'grid size-6 place-items-center rounded-md text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50'

export function SearchSelect(props: SearchSelectProps) {
  const { id, what, items, value, onChange, placeholder, empty, limit = -1, disabled, invalid, className } = props
  return (
    <Combobox.Root
      items={items}
      value={value}
      onValueChange={onChange}
      limit={limit}
      isItemEqualToValue={(a, b) => a.value === b.value}
      disabled={disabled}
    >
      <Combobox.InputGroup
        className={cn(
          'flex h-8 items-center gap-0.5 rounded-lg border border-input pr-1 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/50 has-disabled:opacity-50 has-aria-invalid:border-destructive has-aria-invalid:ring-3 has-aria-invalid:ring-destructive/20 dark:bg-input/30',
          className,
        )}
      >
        <Combobox.Input
          id={id}
          placeholder={placeholder}
          aria-invalid={invalid || undefined}
          className="h-full min-w-0 flex-1 bg-transparent pl-2.5 text-base text-ellipsis outline-none placeholder:text-muted-foreground md:text-sm"
        />
        <Combobox.Clear className={BUTTON} aria-label={`Clear ${what}`} title={`Clear ${what}`}>
          <X aria-hidden className="size-4" />
        </Combobox.Clear>
        <Combobox.Trigger className={BUTTON} aria-label={`Show every ${what}`} title={`Show every ${what}`}>
          <ChevronDownIcon aria-hidden className="size-4" />
        </Combobox.Trigger>
      </Combobox.InputGroup>
      <Combobox.Portal>
        <Combobox.Positioner sideOffset={4} className="isolate z-50 outline-none">
          <Combobox.Popup className="w-(--anchor-width) max-w-(--available-width) min-w-52 rounded-lg bg-popover text-popover-foreground shadow-md ring-1 ring-foreground/10 duration-100 data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0">
            <Combobox.Empty>
              <p className="p-3 text-sm text-muted-foreground">{empty}</p>
            </Combobox.Empty>
            <Combobox.List className="max-h-[min(18rem,var(--available-height))] scroll-py-1 overflow-y-auto overscroll-contain p-1 outline-none data-empty:p-0">
              {(item: SearchItem) => (
                <Combobox.Item
                  key={item.value}
                  value={item}
                  className="relative flex cursor-default items-center rounded-md py-1 pr-8 pl-1.5 text-sm break-words outline-hidden select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
                >
                  <span className="min-w-0">{item.label}</span>
                  <Combobox.ItemIndicator className="absolute right-2">
                    <CheckIcon aria-hidden className="size-4" />
                  </Combobox.ItemIndicator>
                </Combobox.Item>
              )}
            </Combobox.List>
          </Combobox.Popup>
        </Combobox.Positioner>
      </Combobox.Portal>
    </Combobox.Root>
  )
}
