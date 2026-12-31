'use client'
import type { User } from '@adlc/contracts'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../../../../components/ui/select.tsx'

const NOBODY = 'nobody'

interface PersonSelectProps {
  id: string
  /** Who can be picked. */
  people: User[]
  /** Who it is now. Shown even when they can no longer be picked, for example after leaving the project. */
  value: User | null
  disabled?: boolean
  onChange: (id: string | null) => void
}

export function PersonSelect({ id, people, value, disabled, onChange }: PersonSelectProps) {
  const known = value && !people.some((person) => person.id === value.id) ? [...people, value] : people
  const items = [
    { value: NOBODY, label: 'Unassigned' },
    ...known.map(({ id, displayName }) => ({ value: id, label: displayName })),
  ]
  return (
    <Select
      items={items}
      value={value?.id ?? NOBODY}
      disabled={disabled}
      onValueChange={(next) => next && onChange(next === NOBODY ? null : next)}
    >
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map(({ value, label }) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
