// Generates docs/api/contracts.md from the zod schemas in @adlc/contracts. Run it with `npm run docs:api`, which
// builds the package first. With --check it writes nothing and exits 1 when the committed file is out of date.
//
//   node scripts/api-reference.mjs [--check]
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { z } from 'zod'

const V2 = fileURLToPath(new URL('..', import.meta.url))
const CONTRACTS = join(V2, 'packages/contracts')
export const OUTPUT = join(V2, '../docs/api/contracts.md')

/** Reads every contracts module except the index: its built exports and its TypeScript source (for doc comments). */
export async function loadModules(contractsDir = CONTRACTS) {
  const dist = join(contractsDir, 'dist')
  if (!existsSync(dist)) throw new Error(`${dist} is missing. Build the package first: npm run build:packages`)
  const files = readdirSync(dist)
    .filter((file) => file.endsWith('.js') && file !== 'index.js')
    .sort()
  return Promise.all(
    files.map(async (file) => {
      const name = file.slice(0, -'.js'.length)
      return {
        name,
        source: readFileSync(join(contractsDir, 'src', `${name}.ts`), 'utf8'),
        exports: { ...(await import(pathToFileURL(join(dist, file)).href)) },
      }
    }),
  )
}

const isSchema = (value) => value !== null && typeof value === 'object' && '_zod' in value

// A /** doc comment */ whose body cannot contain the end of another comment.
const DOC = String.raw`/\*\*((?:(?!\*/)[\s\S])*)\*/`
const cleanDoc = (raw) =>
  raw
    .split('\n')
    .map((line) => line.replace(/^\s*\*\s?/, '').trim())
    .filter(Boolean)
    .join(' ')
    // A bare URL becomes an <autolink>, without the punctuation that ends the sentence.
    .replace(/(^|[\s(])(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"])/g, '$1<$2>')

/**
 * Finds the doc comments in a module source: one per export, and one per object property inside that export.
 * Exports are returned in source order.
 */
export function readDocs(source) {
  const exportPattern = new RegExp(String.raw`(?:${DOC}\s*)?export (?:const|function) (\w+)`, 'g')
  const matches = [...source.matchAll(exportPattern)]
  return matches.map((match, i) => {
    const block = source.slice(match.index, matches[i + 1]?.index ?? source.length)
    const props = {}
    for (const prop of block.matchAll(new RegExp(String.raw`${DOC}\s*(\w+)\??\s*:`, 'g'))) {
      props[prop[2]] = cleanDoc(prop[1])
    }
    return { name: match[2], doc: match[1] ? cleanDoc(match[1]) : '', props }
  })
}

const wrap = (type) => (type.includes(' ') ? `(${type})` : type)

/** A short TypeScript-like type for a JSON Schema, for the field tables. */
export function describeType(schema) {
  if (!schema || typeof schema !== 'object' || Object.keys(schema).length === 0) return 'any'
  if ('const' in schema) return JSON.stringify(schema.const)
  if (Array.isArray(schema.enum)) return schema.enum.map((value) => JSON.stringify(value)).join(' | ')
  const alternatives = schema.anyOf ?? schema.oneOf
  if (Array.isArray(alternatives)) return alternatives.map(describeType).join(' | ')
  if (Array.isArray(schema.allOf)) return schema.allOf.map(describeType).join(' & ')
  if (typeof schema.$ref === 'string') return schema.$ref.split('/').pop()
  const types = Array.isArray(schema.type) ? schema.type : [schema.type ?? 'any']
  return types
    .map((type) => {
      if (type === 'array') {
        if (Array.isArray(schema.prefixItems)) return `[${schema.prefixItems.map(describeType).join(', ')}]`
        return `${wrap(describeType(schema.items))}[]`
      }
      if (type === 'string' && schema.format) return `string (${schema.format})`
      if (type === 'object' && !schema.properties && typeof schema.additionalProperties === 'object') {
        return `record<string, ${describeType(schema.additionalProperties)}>`
      }
      if (type === 'object' && schema.properties) {
        // Name a variant of a discriminated union by its constant field, for example { kind: "agent" }.
        const tag = Object.entries(schema.properties).find(([, field]) => field && 'const' in field)
        if (tag) return `{ ${tag[0]}: ${JSON.stringify(tag[1].const)} }`
      }
      return type
    })
    .join(' | ')
}

const cell = (text) => text.replaceAll('|', String.raw`\|`).replaceAll('\n', ' ')
const code = (text) => '`' + text + '`'

function toJsonSchema(schema) {
  try {
    return z.toJSONSchema(schema, { unrepresentable: 'any' })
  } catch (error) {
    return { error: error instanceof Error ? error.message : String(error) }
  }
}

function renderSchema(name, schema, docs) {
  const json = toJsonSchema(schema)
  const lines = []
  if ('error' in json) {
    lines.push(`JSON Schema not available: ${json.error}`, '')
    return lines
  }
  if (json.type === 'object' && json.properties) {
    const required = new Set(json.required ?? [])
    lines.push('| Field | Type | Required | Description |', '| --- | --- | --- | --- |')
    for (const [field, fieldSchema] of Object.entries(json.properties)) {
      const description = docs.props[field] || fieldSchema.description || ''
      const type = code(describeType(fieldSchema))
      lines.push(`| ${code(field)} | ${cell(type)} | ${required.has(field) ? 'yes' : 'no'} | ${cell(description)} |`)
    }
  } else {
    lines.push(`Type: ${code(describeType(json))}`)
  }
  lines.push('', '<details>', `<summary>JSON Schema of ${name}</summary>`, '', '```json')
  lines.push(JSON.stringify(json, null, 2), '```', '', '</details>', '')
  return lines
}

function renderValue(value) {
  if (value instanceof RegExp) return [`Pattern: ${code(String(value))}`, '']
  if (Array.isArray(value) && value.every((item) => ['string', 'number', 'boolean'].includes(typeof item))) {
    return [`Values: ${value.map((item) => code(String(item))).join(', ')}`, '']
  }
  return ['```json', JSON.stringify(value, null, 2), '```', '']
}

function renderExport(name, value, docs) {
  const isFunction = typeof value === 'function'
  const lines = [`### ${name}${isFunction ? '()' : ''}`, '']
  if (docs.doc) lines.push(docs.doc, '')
  if (isSchema(value)) lines.push(...renderSchema(name, value, docs))
  else if (isFunction) lines.push(`A helper function. See the source for its signature.`, '')
  else lines.push(...renderValue(value))
  return lines
}

/** Renders the whole reference. The output depends only on the modules, so it is stable between runs. */
export function renderReference(modules) {
  const lines = [
    '# API reference: contracts',
    '',
    '<!-- Generated by v2/scripts/api-reference.mjs from v2/packages/contracts. Do not edit by hand: run `npm run docs:api` in v2/. -->',
    '',
    'The shapes the API, the web app and the VS Code extension share, from `@adlc/contracts`',
    '(`v2/packages/contracts/src/`). Each schema lists its fields and the JSON Schema that zod derives from it.',
    '',
    'HTTP routes are not listed here. Paths in the descriptions leave out the `/api/v1` they start with. The API gateway',
    'spec ([#68](https://github.com/Rajnish-J/ADLC/issues/68)) adds the routes.',
    '',
    '## Modules',
    '',
    ...modules.map((module) => `- [${module.name}](#${module.name.toLowerCase()})`),
    '',
  ]
  for (const module of modules) {
    const docs = readDocs(module.source)
    const order = docs.map((doc) => doc.name)
    const names = Object.keys(module.exports).sort((a, b) => {
      const [ia, ib] = [order.indexOf(a), order.indexOf(b)]
      if (ia === -1 || ib === -1) return ia === ib ? a.localeCompare(b) : ia === -1 ? 1 : -1
      return ia - ib
    })
    lines.push(
      `## ${module.name}`,
      '',
      `Source: [\`${module.name}.ts\`](../../v2/packages/contracts/src/${module.name}.ts)`,
      '',
    )
    for (const name of names) {
      const doc = docs.find((entry) => entry.name === name) ?? { name, doc: '', props: {} }
      lines.push(...renderExport(name, module.exports[name], doc))
    }
  }
  return lines.join('\n').replace(/\n+$/, '\n')
}

const normalise = (text) => text.replaceAll('\r\n', '\n')

async function main() {
  const check = process.argv.includes('--check')
  const content = renderReference(await loadModules())
  const current = existsSync(OUTPUT) ? normalise(readFileSync(OUTPUT, 'utf8')) : null
  if (check) {
    if (current === content) return console.log('docs/api/contracts.md is up to date.')
    console.error('docs/api/contracts.md is out of date. Run `npm run docs:api` in v2/ and commit the result.')
    process.exit(1)
  }
  mkdirSync(dirname(OUTPUT), { recursive: true })
  writeFileSync(OUTPUT, content)
  console.log(current === content ? 'docs/api/contracts.md is unchanged.' : 'Wrote docs/api/contracts.md.')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main()
