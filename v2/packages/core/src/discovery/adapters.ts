// One adapter per convention. Each is pure: it takes a path and the text of the file, and never throws.
import picomatch from 'picomatch'
import { asString, parseYamlMapping, splitFrontmatter } from './frontmatter.js'
import { toolList, type Definition, type SourceKind } from './model.js'

export interface Adapter {
  readonly kind: SourceKind
  /** Which files of a repository it reads. */
  readonly globs: readonly string[]
  parse(path: string, content: string): Definition
}

interface Parsed {
  name: string
  meta: Record<string, unknown>
  instructions: string
  tools?: unknown
  malformed?: boolean
}

function define(sourceKind: SourceKind, sourcePath: string, raw: string, parsed: Parsed): Definition {
  const { name, meta, instructions, malformed = false } = parsed
  const description = asString(meta.description ?? meta.summary)
  const tools = toolList(parsed.tools)
  const issues: string[] = []
  if (malformed) issues.push('The YAML of the file could not be read.')
  if (!name) issues.push('The name is missing.')
  if (!description) issues.push('The description is missing.')
  if (!instructions) issues.push('There are no instructions.')
  if (sourceKind === 'claude-skill' && tools.some((tool) => /^(bash|shell|sh|exec)$/i.test(tool))) {
    issues.push('It asks for a shell. Review it before trusting it.')
  }
  return {
    name,
    description,
    instructions,
    tools,
    model: asString(meta.model) || null,
    stage: asString(meta.stage ?? meta.sdlcStage ?? meta.sdlc_stage) || null,
    sourceKind,
    sourcePath,
    raw,
    status: malformed ? 'skipped' : issues.length > 0 ? 'needs-attention' : 'valid',
    issues,
  }
}

const fileName = (path: string) => path.split('/').at(-1)!
const folderName = (path: string) => path.split('/').at(-2) ?? ''

/** A Markdown file with an optional YAML block: the block describes it, the body is the instructions. */
function markdown(
  kind: SourceKind,
  globs: readonly string[],
  nameOf: (path: string, body: string) => string,
  toolsOf: (meta: Record<string, unknown>) => unknown = (meta) => meta.tools,
): Adapter {
  return {
    kind,
    globs,
    parse(path, content) {
      const { meta, body, malformed } = splitFrontmatter(content)
      const name = asString(meta.name) || nameOf(path, body)
      return define(kind, path, content, { name, meta, instructions: body, tools: toolsOf(meta), malformed })
    },
  }
}

const claudeAgent = markdown('claude-agent', ['.claude/agents/**/*.md'], (path) => {
  const base = fileName(path).replace(/\.md$/i, '')
  // .claude/agents/brd-generator/AGENT.md is called brd-generator.
  return /^agent$/i.test(base) ? folderName(path) : base
})

const claudeSkill = markdown(
  'claude-skill',
  ['.claude/skills/**/SKILL.md'],
  (path) => folderName(path),
  (meta) => meta.tools ?? meta['allowed-tools'],
)

const agentsMd = markdown('agents-md', ['**/AGENTS.md'], (path, body) => {
  const heading = /^#\s+(.+)$/m.exec(body)?.[1]?.trim()
  const folder = folderName(path)
  return heading || (folder ? `${folder} agents` : 'AGENTS')
})

const copilotAgent = markdown('copilot-agent', ['.github/agents/**/*.agent.md'], (path) =>
  fileName(path).replace(/\.agent\.md$/i, ''),
)

const cursorRules = markdown(
  'cursor-rules',
  ['.cursor/rules/**/*.mdc'],
  (path) => fileName(path).replace(/\.mdc$/i, ''),
  () => [],
)

/** A whole-file YAML document. Tools differ in what they call the fields. */
const agentYaml: Adapter = {
  kind: 'agent-yaml',
  globs: ['**/agent.yaml', '**/agent.yml'],
  parse(path, content) {
    const meta = parseYamlMapping(content)
    if (!meta) return define('agent-yaml', path, content, { name: '', meta: {}, instructions: '', malformed: true })
    return define('agent-yaml', path, content, {
      name: asString(meta.name ?? meta.id ?? meta.title),
      meta,
      instructions: asString(meta.instructions ?? meta.system_prompt ?? meta.systemPrompt ?? meta.prompt),
      tools: meta.tools ?? meta.allowed_tools ?? meta.allowedTools,
    })
  },
}

/** In the order of preference: when two conventions declare the same name, the earlier one wins. */
export const ADAPTERS: readonly Adapter[] = [claudeAgent, claudeSkill, agentsMd, agentYaml, copilotAgent, cursorRules]

const MATCHERS = ADAPTERS.map((adapter) => ({ adapter, matches: picomatch([...adapter.globs], { dot: true }) }))

/** The adapter that reads this path, or null. */
export const adapterFor = (path: string): Adapter | null =>
  MATCHERS.find(({ matches }) => matches(path))?.adapter ?? null
