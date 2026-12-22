import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { describeType, loadModules, OUTPUT, readDocs, renderReference } from '../scripts/api-reference.mjs'

const SOURCE = `import { z } from 'zod'

/** Where a widget is shown. */
export const PLACES = ['home', 'away'] as const
export const PlaceSchema = z.enum(PLACES)

/**
 * A widget on a board.
 * Created by a user.
 */
export const WidgetSchema = z.object({
  /** Unique per board. */
  name: z.string(),
  place: PlaceSchema.optional(),
  /** Null until it is archived. */
  archivedAt: z.iso.datetime().nullable(),
  tags: z.array(z.string()),
  owner: z.object({ id: z.uuid() }),
  settings: z.record(z.string(), z.number()),
  createdOn: z.date(),
})

/** Builds the label of a widget. */
export function widgetLabel(name: string): string {
  return name
}

export const NAME_PATTERN = /^[a-z]+$/
export const RatingSchema = z.union([z.literal(1), z.literal(-1)])
`

const PLACES = ['home', 'away'] as const
const PlaceSchema = z.enum(PLACES)
const MODULE = {
  name: 'widgets',
  source: SOURCE,
  exports: {
    PLACES,
    PlaceSchema,
    WidgetSchema: z.object({
      name: z.string(),
      place: PlaceSchema.optional(),
      archivedAt: z.iso.datetime().nullable(),
      tags: z.array(z.string()),
      owner: z.object({ id: z.uuid() }),
      settings: z.record(z.string(), z.number()),
      createdOn: z.date(),
    }),
    widgetLabel: (name: string) => name,
    NAME_PATTERN: /^[a-z]+$/,
    RatingSchema: z.union([z.literal(1), z.literal(-1)]),
  },
}

describe('readDocs', () => {
  it('finds export and property doc comments in source order', () => {
    const docs = readDocs(SOURCE)
    expect(docs.map((doc) => doc.name)).toEqual([
      'PLACES',
      'PlaceSchema',
      'WidgetSchema',
      'widgetLabel',
      'NAME_PATTERN',
      'RatingSchema',
    ])
    expect(docs[0]?.doc).toBe('Where a widget is shown.')
    expect(docs[1]?.doc).toBe('')
    expect(docs[2]?.doc).toBe('A widget on a board. Created by a user.')
    expect(docs[2]?.props).toEqual({ name: 'Unique per board.', archivedAt: 'Null until it is archived.' })
  })

  it('turns bare URLs into autolinks without the punctuation after them', () => {
    const source = [
      '/** For example https://example.com/a-b, or (https://example.com/c). */',
      'export const A = 1',
      '/** Already linked: <https://example.com/d> and [docs](https://example.com/e). */',
      'export const B = 2',
    ].join('\n')
    const [a, b] = readDocs(source)
    expect(a?.doc).toBe('For example <https://example.com/a-b>, or (<https://example.com/c>).')
    expect(b?.doc).toBe('Already linked: <https://example.com/d> and [docs](<https://example.com/e>).')
  })
})

describe('describeType', () => {
  it.each([
    [{ type: 'string' }, 'string'],
    [{ type: 'string', format: 'uuid' }, 'string (uuid)'],
    [{ type: 'string', enum: ['a', 'b'] }, '"a" | "b"'],
    [{ const: 1 }, '1'],
    [{ anyOf: [{ type: 'string', format: 'date-time' }, { type: 'null' }] }, 'string (date-time) | null'],
    [{ type: 'array', items: { type: 'string' } }, 'string[]'],
    [{ type: 'array', items: { anyOf: [{ type: 'string' }, { type: 'number' }] } }, '(string | number)[]'],
    [{ type: 'array', prefixItems: [{ type: 'string' }, { type: 'number' }] }, '[string, number]'],
    [
      { type: 'object', additionalProperties: { type: 'number' }, propertyNames: { type: 'string' } },
      'record<string, number>',
    ],
    [{ type: 'object', properties: { a: { type: 'string' } } }, 'object'],
    [
      { type: 'object', properties: { kind: { type: 'string', const: 'agent' }, a: { type: 'string' } } },
      '{ kind: "agent" }',
    ],
    [{ $ref: '#/$defs/Widget' }, 'Widget'],
    [{}, 'any'],
  ])('%j is %s', (schema, expected) => {
    expect(describeType(schema)).toBe(expected)
  })
})

describe('renderReference', () => {
  const output = renderReference([MODULE])

  it('lists each module and links its source', () => {
    expect(output).toContain('- [widgets](#widgets)')
    expect(output).toContain('## widgets')
    expect(output).toContain('Source: [`widgets.ts`](../../v2/packages/contracts/src/widgets.ts)')
  })

  it('renders an object schema as a field table with required flags and doc comments', () => {
    expect(output).toContain('### WidgetSchema\n\nA widget on a board. Created by a user.')
    expect(output).toContain('| `name` | `string` | yes | Unique per board. |')
    expect(output).toContain('| `place` | `"home" \\| "away"` | no |  |')
    expect(output).toContain('| `archivedAt` | `string (date-time) \\| null` | yes | Null until it is archived. |')
    expect(output).toContain('| `tags` | `string[]` | yes |  |')
    expect(output).toContain('| `owner` | `object` | yes |  |')
    expect(output).toContain('| `settings` | `record<string, number>` | yes |  |')
  })

  it('renders a schema zod cannot express in JSON Schema as any, without failing', () => {
    expect(output).toContain('| `createdOn` | `any` | yes |  |')
  })

  it('adds the JSON Schema in a collapsible block', () => {
    expect(output).toContain('<summary>JSON Schema of WidgetSchema</summary>')
    expect(output).toContain('"$schema": "https://json-schema.org/draft/2020-12/schema"')
  })

  it('renders enums, unions, constants, patterns and functions', () => {
    expect(output).toContain('### PlaceSchema\n\nType: `"home" | "away"`')
    expect(output).toContain('### PLACES\n\nWhere a widget is shown.\n\nValues: `home`, `away`')
    expect(output).toContain('### RatingSchema\n\nType: `1 | -1`')
    expect(output).toContain('### NAME_PATTERN\n\nPattern: `/^[a-z]+$/`')
    expect(output).toContain('### widgetLabel()\n\nBuilds the label of a widget.')
  })

  it('keeps exports in source order and ends with one newline', () => {
    const headings = [...output.matchAll(/^### (\w+)/gm)].map((match) => match[1])
    expect(headings).toEqual(['PLACES', 'PlaceSchema', 'WidgetSchema', 'widgetLabel', 'NAME_PATTERN', 'RatingSchema'])
    expect(output.endsWith('\n')).toBe(true)
    expect(output.endsWith('\n\n')).toBe(false)
  })

  it('is stable between runs', () => {
    expect(renderReference([MODULE])).toBe(output)
  })
})

describe('docs/api/contracts.md', () => {
  it('matches the contracts (run `npm run docs:api` after changing them)', async () => {
    const committed = readFileSync(OUTPUT, 'utf8').replaceAll('\r\n', '\n')
    expect(committed).toBe(renderReference(await loadModules()))
  })
})
