'use client'
// The controls of the settings panel: each with its label, and the error under it.
import { useId, useRef, useState, type ReactNode } from 'react'
import { Input } from '../../../../../../components/ui/input.tsx'
import { Label } from '../../../../../../components/ui/label.tsx'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '../../../../../../components/ui/select.tsx'
import { Textarea } from '../../../../../../components/ui/textarea.tsx'

interface FieldProps {
  label: string
  error?: string | undefined
  hint?: string
  /** The label is only for screen readers, where the place says what it is. */
  quiet?: boolean
}

function Field({ id, label, error, hint, quiet = false, children }: FieldProps & { id: string; children: ReactNode }) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id} className={quiet ? 'sr-only' : undefined}>
        {label}
      </Label>
      {children}
      {error ? (
        <p id={`${id}-note`} role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : (
        hint && (
          <p id={`${id}-note`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        )
      )}
    </div>
  )
}

const describe = (id: string, { error, hint }: Pick<FieldProps, 'error' | 'hint'>) => ({
  id,
  'aria-invalid': error !== undefined,
  'aria-describedby': error || hint ? `${id}-note` : undefined,
})

interface TextFieldProps extends FieldProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  long?: boolean
  /** What to offer while somebody types. */
  suggestions?: readonly string[]
}

export function TextField({ value, onChange, placeholder, long = false, suggestions, ...field }: TextFieldProps) {
  const id = useId()
  const list = suggestions && suggestions.length > 0 ? `${id}-list` : undefined
  const Control = long ? Textarea : Input
  return (
    <Field id={id} {...field}>
      <Control
        {...describe(id, field)}
        value={value}
        placeholder={placeholder}
        {...(list && { list })}
        onChange={(event: { target: { value: string } }) => onChange(event.target.value)}
      />
      {list && (
        <datalist id={list}>
          {suggestions!.map((one) => (
            <option key={one} value={one} />
          ))}
        </datalist>
      )}
    </Field>
  )
}

interface NumberFieldProps extends FieldProps {
  value: number | null
  /** NaN for text that is no number, and null for no text. */
  onChange: (value: number | null) => void
  placeholder?: string
}

const numberIn = (text: string) => (text.trim() === '' ? null : Number(text))

export function NumberField({ value, onChange, placeholder, ...field }: NumberFieldProps) {
  const id = useId()
  const [typed, setTyped] = useState('')
  // What was typed stays as it is, such as "1." on the way to "1.5", unless the value changed in another way.
  const text = Object.is(numberIn(typed), value) ? typed : value === null || Number.isNaN(value) ? '' : String(value)
  return (
    <Field id={id} {...field}>
      <Input
        {...describe(id, field)}
        inputMode="decimal"
        className="tabular-nums"
        value={text}
        placeholder={placeholder}
        onChange={(event) => {
          setTyped(event.target.value)
          onChange(numberIn(event.target.value))
        }}
      />
    </Field>
  )
}

export interface Choice {
  value: string
  label: string
}

interface ChoiceFieldProps extends FieldProps {
  /** Null when nothing is chosen. */
  value: string | null
  choices: readonly Choice[]
  onChange: (value: string) => void
  /** Shown while nothing is chosen. */
  placeholder?: string
}

export function ChoiceField({ value, choices, onChange, placeholder, ...field }: ChoiceFieldProps) {
  const id = useId()
  return (
    <Field id={id} {...field}>
      <Select items={choices} value={value} onValueChange={(next) => next !== null && onChange(next)}>
        <SelectTrigger {...describe(id, field)} className="w-full">
          <SelectValue placeholder={placeholder} />
        </SelectTrigger>
        <SelectContent>
          {choices.map(({ value, label }) => (
            <SelectItem key={value} value={value}>
              {label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </Field>
  )
}

interface PromptFieldProps extends FieldProps {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  /** Text that can be put in where the cursor is. */
  inserts: readonly Choice[]
}

/** Long text, with values to insert. */
export function PromptField({ value, onChange, placeholder, inserts, ...field }: PromptFieldProps) {
  const id = useId()
  const cursor = useRef<number | null>(null)
  const insert = (text: string) => {
    const at = Math.min(cursor.current ?? value.length, value.length)
    cursor.current = at + text.length
    onChange(value.slice(0, at) + text + value.slice(at))
  }
  return (
    <div className="space-y-2">
      <Field id={id} {...field}>
        <Textarea
          {...describe(id, field)}
          value={value}
          placeholder={placeholder}
          onSelect={(event) => {
            cursor.current = event.currentTarget.selectionEnd
          }}
          onChange={(event) => {
            cursor.current = event.target.selectionEnd
            onChange(event.target.value)
          }}
        />
      </Field>
      <ChoiceField
        label="Insert a value into the prompt"
        quiet
        value={null}
        placeholder="Insert a value"
        choices={inserts}
        onChange={insert}
      />
    </div>
  )
}
