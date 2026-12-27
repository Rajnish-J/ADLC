// The one shape every agent or skill convention is read into. Discovered content is only ever read, never executed.

export const SOURCE_KINDS = [
  'claude-agent',
  'claude-skill',
  'agents-md',
  'agent-yaml',
  'copilot-agent',
  'cursor-rules',
] as const
export type SourceKind = (typeof SOURCE_KINDS)[number]

export const SOURCE_LABELS: Record<SourceKind, string> = {
  'claude-agent': 'Claude agents',
  'claude-skill': 'Claude skills',
  'agents-md': 'AGENTS.md',
  'agent-yaml': 'agent.yaml',
  'copilot-agent': 'GitHub agents',
  'cursor-rules': 'Cursor rules',
}

/** `skipped`: the file could not be read. `needs-attention`: read, but something is missing. */
export type DiscoveryStatus = 'valid' | 'skipped' | 'needs-attention'

export interface Definition {
  name: string
  description: string
  /** The system prompt, or the rule text. */
  instructions: string
  tools: string[]
  model: string | null
  /** The part of the work it covers, when the file says so. */
  stage: string | null
  sourceKind: SourceKind
  /** Path in the repository, with `/` between folders. */
  sourcePath: string
  /** The text of the file. */
  raw: string
  status: DiscoveryStatus
  issues: string[]
}

/** Skills are capabilities an agent loads; everything else is an agent. */
export const kindOf = (kind: SourceKind): 'agent' | 'skill' => (kind === 'claude-skill' ? 'skill' : 'agent')

/** Lowercase and hyphenated. Empty for a name with no letter or digit. */
export function slug(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

/** Tools are written as a list or as one comma-separated line. */
export function toolList(value: unknown): string[] {
  const items = Array.isArray(value) ? value : typeof value === 'string' ? value.split(',') : []
  return items.map((item) => String(item).trim()).filter(Boolean)
}
