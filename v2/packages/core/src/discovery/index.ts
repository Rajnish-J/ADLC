// Finds the agents and skills defined in a repository's files. Pure: no file system and nothing is executed. Kept out
// of the main @adlc/core entry, so that the web bundle does not carry js-yaml.
import { adapterFor, ADAPTERS } from './adapters.js'
import { kindOf, slug, type Definition } from './model.js'

export * from './adapters.js'
export * from './frontmatter.js'
export * from './model.js'

export interface SourceFile {
  path: string
  content: string
}

/** A definition, and the files that define the same agent or skill again. */
export interface Found {
  definition: Definition
  /** They are not used. In the order of preference. */
  duplicates: Definition[]
}

export interface Inspection {
  /** Sorted by path. */
  found: Found[]
  /** The files that could not be parsed, sorted by path. */
  skipped: Definition[]
}

const byPath = (a: Definition, b: Definition) => (a.sourcePath < b.sourcePath ? -1 : 1)

/**
 * Everything these files define. Files no adapter reads are left out. An agent and a skill may share a name; two of
 * one kind may not, and the preferred convention wins.
 */
export function inspect(files: readonly SourceFile[]): Inspection {
  const rank = (definition: Definition) => ADAPTERS.findIndex(({ kind }) => kind === definition.sourceKind)
  const all = files.flatMap(({ path, content }) => adapterFor(path)?.parse(path, content) ?? [])
  const usable = all.filter(({ status }) => status !== 'skipped').sort((a, b) => rank(a) - rank(b) || byPath(a, b))
  const byName = new Map<string, Found>()
  for (const definition of usable) {
    const name = slug(definition.name)
    const key = `${kindOf(definition.sourceKind)}:${name || definition.sourcePath}`
    const first = byName.get(key)
    if (first) first.duplicates.push(definition)
    else byName.set(key, { definition, duplicates: [] })
  }
  return {
    found: [...byName.values()].sort((a, b) => byPath(a.definition, b.definition)),
    skipped: all.filter(({ status }) => status === 'skipped').sort(byPath),
  }
}

/** The definitions in these files, sorted by path, without the files that cannot be parsed and the duplicates. */
export const discover = (files: readonly SourceFile[]): Definition[] =>
  inspect(files).found.map(({ definition }) => definition)
