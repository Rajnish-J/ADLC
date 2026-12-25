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

/**
 * The definitions in these files, sorted by path. Files no adapter reads and files that cannot be parsed are left
 * out. An agent and a skill may share a name; two of one kind may not, and the preferred convention wins.
 */
export function discover(files: readonly SourceFile[]): Definition[] {
  const rank = (definition: Definition) => ADAPTERS.findIndex(({ kind }) => kind === definition.sourceKind)
  const found = files
    .flatMap(({ path, content }) => adapterFor(path)?.parse(path, content) ?? [])
    .filter((definition) => definition.status !== 'skipped')
    .sort((a, b) => rank(a) - rank(b) || (a.sourcePath < b.sourcePath ? -1 : 1))
  const byName = new Map<string, Definition>()
  for (const definition of found) {
    const name = slug(definition.name)
    const key = `${kindOf(definition.sourceKind)}:${name || definition.sourcePath}`
    if (!byName.has(key)) byName.set(key, definition)
  }
  return [...byName.values()].sort((a, b) => (a.sourcePath < b.sourcePath ? -1 : 1))
}
