'use client'
// Picks one of a few. A choice can have the value null, such as "everything".
import type { ReactNode } from 'react'
import { Label } from './ui/label.tsx'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './ui/select.tsx'

export interface Choice<T extends string = string> {
  value: T | null
  label: string
}

interface ChoiceSelectProps<T extends string> {
  id: string
  label: ReactNode
  choices: readonly Choice<T>[]
  value: T | null
  onChange: (value: T | null) => void
  disabled?: boolean
  className?: string
}

export function ChoiceSelect<T extends string>(props: ChoiceSelectProps<T>) {
  const { id, label, choices, value, onChange, disabled, className = 'w-44' } = props
  return (
    // Not space-y: the select adds a hidden input, which would leave a margin under the button.
    <div className="flex min-w-0 flex-col gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select items={choices} value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger id={id} className={className}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent alignItemWithTrigger={false}>
          {choices.map(({ value, label }) => (
            <SelectItem key={value ?? ''} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
