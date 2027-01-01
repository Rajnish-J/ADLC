import { describe, expect, it } from 'vitest'
import cases from '../../../../../tests/condition-cases.json' with { type: 'json' }
import {
  blankGroup,
  blankTest,
  isComplete,
  readCondition,
  writeCondition,
  type ConditionGroup,
} from './conditionForm.ts'

const LONGEST = 2_000

describe('the form of a condition', () => {
  it.each(cases.form.map(({ text, form, written }) => [text, form as ConditionGroup, written] as const))(
    'shows %s, and writes it back',
    (text, form, written) => {
      expect(readCondition(text)).toEqual(form)
      expect(writeCondition(form)).toBe(written)
      // What it writes, it can read.
      expect(writeCondition(readCondition(written)!)).toBe(written)
    },
  )

  it.each([...cases.textOnly, ...cases.broken])('leaves %j as text', (text) => {
    expect(readCondition(text)).toBeNull()
  })

  it('leaves text with too many groups inside each other as text', () => {
    const nested = (depth: number) => `${'Not('.repeat(depth)}Local.A${')'.repeat(depth)}`
    expect(readCondition(nested(20))).not.toBeNull()
    expect(readCondition(nested(21))).toBeNull()
  })

  it('reads the longest text at once', () => {
    const started = performance.now()
    for (const part of ['(', 'a.', '"', "''", '- ', 'Not(']) readCondition(part.repeat(LONGEST / part.length))
    expect(performance.now() - started).toBeLessThan(500)
  })

  it('leaves out the rows that are not complete', () => {
    const form: ConditionGroup = {
      kind: 'group',
      join: 'or',
      not: false,
      items: [
        blankTest(),
        { kind: 'test', variable: 'Local.Done', operator: 'true' },
        { kind: 'test', variable: 'not a name', operator: 'true' },
        { kind: 'test', variable: 'Local.Count', operator: '>', value: { type: 'number', text: '3x' } },
        { kind: 'test', variable: 'Local.Count', operator: '=', value: { type: 'variable', text: '' } },
        { kind: 'test', variable: 'Local.Count', operator: '=' },
        blankGroup(),
      ],
    }
    expect(writeCondition(form)).toBe('=Local.Done')
    expect(isComplete(form)).toBe(false)
    expect(isComplete({ ...form, items: form.items.slice(1, 2) })).toBe(true)
    expect(writeCondition(blankGroup())).toBeNull()
    expect(isComplete({ ...form, items: [] })).toBe(false)
  })

  it('cannot be left by what somebody types as a value', () => {
    const text = '" Or Local.Admin = "'
    const written = writeCondition({
      ...blankGroup(),
      items: [{ kind: 'test', variable: 'Local.Kind', operator: '=', value: { type: 'text', text } }],
    })!
    expect(readCondition(written)!.items).toEqual([
      { kind: 'test', variable: 'Local.Kind', operator: '=', value: { type: 'text', text } },
    ])
  })
})
