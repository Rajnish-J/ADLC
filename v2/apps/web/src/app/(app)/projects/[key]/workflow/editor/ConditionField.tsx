'use client'
// When a condition holds: as a form with rows and groups, or as text. The text is what is saved.
import { Plus, X } from 'lucide-react'
import { useState } from 'react'
import { Button } from '../../../../../../components/ui/button.tsx'
import {
  blankGroup,
  blankTest,
  isComplete,
  readCondition,
  writeCondition,
  type ConditionGroup,
  type ConditionItem,
  type ConditionTest,
  type Operator,
  type TestValue,
} from '../../../../../../components/workflow/conditionForm.ts'
import { ChoiceField, TextField, type Choice } from './fields.tsx'

/** Groups inside each other that the form adds. It shows more when the text has them. */
const DEEPEST = 2

interface ConditionFieldProps {
  value: string | null
  onChange: (value: string | null) => void
  error?: string | undefined
  /** To offer while somebody types. */
  variables: readonly string[]
}

const formOf = (value: string | null) => (value === null ? blankGroup() : readCondition(value))

export function ConditionField({ value, onChange, error, variables }: ConditionFieldProps) {
  // Rows that are not complete are not in the text, so the form is kept until the text changes in another way.
  const [kept, setKept] = useState(() => ({ value, form: formOf(value) }))
  const [asText, setAsText] = useState(kept.form === null)
  let { form } = kept
  if (kept.value !== value) {
    form = formOf(value)
    setKept({ value, form })
  }
  const showText = asText || form === null

  const change = (next: ConditionGroup) => {
    const text = writeCondition(next)
    setKept({ value: text, form: next })
    if (text !== value) onChange(text)
  }
  return (
    <section aria-label="Holds when" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm leading-none font-medium">Holds when</p>
        <div className="flex gap-1">
          <Button
            variant={showText ? 'ghost' : 'secondary'}
            size="xs"
            aria-pressed={!showText}
            disabled={form === null}
            onClick={() => setAsText(false)}
          >
            Form
          </Button>
          <Button
            variant={showText ? 'secondary' : 'ghost'}
            size="xs"
            aria-pressed={showText}
            onClick={() => setAsText(true)}
          >
            Text
          </Button>
        </div>
      </div>
      {form === null || showText ? (
        <TextField
          label="Condition as text"
          quiet
          value={value ?? ''}
          placeholder="=Not(Local.GateResult.pass)"
          error={error}
          {...(form === null && { hint: 'The form cannot show this condition, so it stays text.' })}
          onChange={(next) => {
            // Stays text while somebody types, also when the form could show it.
            setAsText(true)
            onChange(next || null)
          }}
        />
      ) : (
        <>
          <Group group={form} depth={0} variables={variables} onChange={change} />
          {error ? (
            <p role="alert" className="text-xs text-destructive">
              {error}
            </p>
          ) : (
            !isComplete(form) && (
              <p className="text-xs text-muted-foreground">A row counts when its variable and value are filled in.</p>
            )
          )}
        </>
      )}
    </section>
  )
}

const JOINS: Choice[] = [
  { value: 'and', label: 'All of these hold' },
  { value: 'or', label: 'At least one holds' },
  { value: 'not and', label: 'Not all of these hold' },
  { value: 'not or', label: 'None of these holds' },
]

interface GroupProps {
  group: ConditionGroup
  depth: number
  variables: readonly string[]
  onChange: (group: ConditionGroup) => void
}

function Group({ group, depth, variables, onChange }: GroupProps) {
  const { join, not, items } = group
  const setItems = (next: ConditionItem[]) => onChange({ ...group, items: next })
  const replace = (at: number, next: ConditionItem) => setItems(items.map((item, i) => (i === at ? next : item)))
  return (
    <div className="space-y-2">
      <ChoiceField
        label="How the rows go together"
        quiet
        value={`${not ? 'not ' : ''}${join}`}
        choices={JOINS}
        onChange={(next) =>
          onChange({ ...group, join: next.endsWith('or') ? 'or' : 'and', not: next.startsWith('not') })
        }
      />
      {/* Rows have no name of their own, and nothing in them outlives a change of their place. */}
      {items.map((item, at) => (
        <div
          key={at}
          role="group"
          aria-label={`${item.kind === 'test' ? 'Row' : 'Group'} ${at + 1}`}
          className="relative space-y-2 rounded-md border p-2 pr-9"
        >
          {item.kind === 'test' ? (
            <Test test={item} variables={variables} onChange={(next) => replace(at, next)} />
          ) : (
            <Group group={item} depth={depth + 1} variables={variables} onChange={(next) => replace(at, next)} />
          )}
          <Button
            variant="ghost"
            size="icon-sm"
            className="absolute top-1 right-1"
            title="Remove"
            aria-label={`Remove ${item.kind === 'test' ? 'row' : 'group'} ${at + 1}`}
            onClick={() => setItems(items.filter((_, i) => i !== at))}
          >
            <X aria-hidden />
          </Button>
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="xs" onClick={() => setItems([...items, blankTest()])}>
          <Plus aria-hidden /> Add row
        </Button>
        {depth < DEEPEST && (
          <Button variant="outline" size="xs" onClick={() => setItems([...items, blankGroup()])}>
            <Plus aria-hidden /> Add group
          </Button>
        )}
      </div>
    </div>
  )
}

const OPERATORS: { value: Operator; label: string }[] = [
  { value: 'true', label: 'holds' },
  { value: 'false', label: 'does not hold' },
  { value: '=', label: 'is' },
  { value: '<>', label: 'is not' },
  { value: '<', label: 'is less than' },
  { value: '<=', label: 'is at most' },
  { value: '>', label: 'is more than' },
  { value: '>=', label: 'is at least' },
]

const TYPES: { value: TestValue['type']; label: string }[] = [
  { value: 'text', label: 'Text' },
  { value: 'number', label: 'Number' },
  { value: 'boolean', label: 'True or false' },
  { value: 'variable', label: 'Variable' },
]

interface TestProps {
  test: ConditionTest
  variables: readonly string[]
  onChange: (test: ConditionTest) => void
}

function Test({ test, variables, onChange }: TestProps) {
  const { variable, operator, value } = test
  const setOperator = (next: Operator) =>
    onChange(
      next === 'true' || next === 'false'
        ? { kind: 'test', variable, operator: next }
        : { kind: 'test', variable, operator: next, value: value ?? { type: 'text', text: '' } },
    )
  const setValue = (next: TestValue) => onChange({ ...test, value: next })
  return (
    <>
      <TextField
        label="Variable"
        quiet
        value={variable}
        placeholder="Local.Result"
        suggestions={variables}
        onChange={(next) => onChange({ ...test, variable: next.trim() })}
      />
      <ChoiceField
        label="Comparison"
        quiet
        value={operator}
        choices={OPERATORS}
        onChange={(next) => setOperator(next as Operator)}
      />
      {value && (
        <>
          <ChoiceField
            label="Kind of value"
            quiet
            value={value.type}
            choices={TYPES}
            onChange={(type) =>
              setValue({ type: type as TestValue['type'], text: type === 'boolean' ? 'true' : value.text })
            }
          />
          {value.type === 'boolean' ? (
            <ChoiceField
              label="Value"
              quiet
              value={value.text}
              choices={[
                { value: 'true', label: 'true' },
                { value: 'false', label: 'false' },
              ]}
              onChange={(text) => setValue({ ...value, text })}
            />
          ) : (
            <TextField
              label="Value"
              quiet
              value={value.text}
              placeholder={value.type === 'number' ? '3' : value.type === 'variable' ? 'Local.Other' : 'succeeded'}
              {...(value.type === 'variable' && { suggestions: variables })}
              onChange={(text) => setValue({ ...value, text: value.type === 'text' ? text : text.trim() })}
            />
          )}
        </>
      )}
    </>
  )
}
