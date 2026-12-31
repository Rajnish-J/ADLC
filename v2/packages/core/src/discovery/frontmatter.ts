// YAML, alone or as the `---` block at the top of a Markdown file. js-yaml's `load` builds only plain data.
import { load } from 'js-yaml'

const FENCE = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/

const withoutBom = (content: string) => content.replace(/^\uFEFF/, '')

/** A YAML mapping, or null for anything else, also for YAML that does not parse. */
export function parseYamlMapping(content: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = load(withoutBom(content))
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export interface Frontmatter {
  /** Empty without a block, or with one that does not parse. */
  meta: Record<string, unknown>
  body: string
  /** There was a `---` block, and it is not a YAML mapping. */
  malformed: boolean
}

export function splitFrontmatter(content: string): Frontmatter {
  const text = withoutBom(content)
  const match = FENCE.exec(text)
  if (!match) return { meta: {}, body: text.trim(), malformed: false }
  const meta = parseYamlMapping(match[1]!)
  return { meta: meta ?? {}, body: text.slice(match[0].length).trim(), malformed: meta === null }
}

/** A YAML value as a trimmed line of text. Lists and mappings are not text. */
export function asString(value: unknown): string {
  if (typeof value === 'string') return value.trim()
  return typeof value === 'number' || typeof value === 'boolean' ? String(value) : ''
}
