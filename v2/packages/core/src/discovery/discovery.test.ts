import { describe, expect, it } from 'vitest'
import { adapterFor, discover, inspect, kindOf, SOURCE_KINDS } from './index.js'

const frontmatter = (fields: string, body = 'Do the work.') => `---\n${fields}\n---\n\n${body}\n`

const read = (path: string, content: string) => adapterFor(path)!.parse(path, content)

describe('which files are read', () => {
  it.each([
    ['.claude/agents/reviewer.md', 'claude-agent'],
    ['.claude/agents/ba/brd/AGENT.md', 'claude-agent'],
    ['.claude/skills/deploy/SKILL.md', 'claude-skill'],
    ['AGENTS.md', 'agents-md'],
    ['packages/web/AGENTS.md', 'agents-md'],
    ['agent.yaml', 'agent-yaml'],
    ['tools/bot/agent.yml', 'agent-yaml'],
    ['.github/agents/triage.agent.md', 'copilot-agent'],
    ['.cursor/rules/style.mdc', 'cursor-rules'],
  ])('%s', (path, kind) => {
    expect(adapterFor(path)?.kind).toBe(kind)
  })

  it.each(['README.md', '.github/copilot-instructions.md', '.github/agents/notes.md', 'claude/agents/a.md'])(
    'not %s',
    (path) => {
      expect(adapterFor(path)).toBeNull()
    },
  )
})

describe('parsing', () => {
  it('reads a Claude agent', () => {
    const content = frontmatter('name: Reviewer\ndescription: Reviews\ntools: Read, Grep\nmodel: opus\nstage: review')
    expect(read('.claude/agents/r.md', content)).toMatchObject({
      name: 'Reviewer',
      description: 'Reviews',
      tools: ['Read', 'Grep'],
      model: 'opus',
      stage: 'review',
      instructions: 'Do the work.',
      status: 'valid',
      issues: [],
    })
  })

  it('names a definition after its file or folder when it does not say', () => {
    expect(read('.claude/agents/planner.md', 'Plan.').name).toBe('planner')
    expect(read('.claude/agents/ba/AGENT.md', 'Plan.').name).toBe('ba')
    expect(read('.claude/skills/deploy/SKILL.md', 'Ship.').name).toBe('deploy')
    expect(read('AGENTS.md', '# House rules\n\nBe kind.').name).toBe('House rules')
    expect(read('web/AGENTS.md', 'Be kind.').name).toBe('web agents')
    expect(read('.github/agents/triage.agent.md', 'Sort.').name).toBe('triage')
    expect(read('.cursor/rules/style.mdc', 'Tabs.').name).toBe('style')
  })

  it('reads an agent.yaml with its aliases', () => {
    const content = 'title: Bot\nsummary: Helps\nsystem_prompt: Help.\nallowed_tools: [Read]\n'
    expect(read('agent.yaml', content)).toMatchObject({
      name: 'Bot',
      description: 'Helps',
      instructions: 'Help.',
      tools: ['Read'],
      status: 'valid',
    })
  })

  it('marks what is missing, and warns about a skill that asks for a shell', () => {
    expect(read('.claude/agents/a.md', '')).toMatchObject({ status: 'needs-attention' })
    const skill = read('.claude/skills/x/SKILL.md', frontmatter('description: d\nallowed-tools: [Bash]'))
    expect(skill.issues).toEqual(['It asks for a shell. Review it before trusting it.'])
  })

  it('skips what cannot be parsed', () => {
    expect(read('.claude/agents/a.md', frontmatter('name: [')).status).toBe('skipped')
    expect(read('agent.yaml', '- just\n- a list').status).toBe('skipped')
    expect(discover([{ path: 'agent.yaml', content: 'name: [' }])).toEqual([])
  })
})

describe('discover', () => {
  it('keeps one definition per name and kind, preferring Claude, and sorts by path', () => {
    const found = discover([
      { path: '.cursor/rules/reviewer.mdc', content: 'Cursor.' },
      { path: '.claude/agents/reviewer.md', content: 'Claude.' },
      { path: '.claude/skills/reviewer/SKILL.md', content: 'Skill.' },
      { path: 'README.md', content: 'No.' },
    ])
    expect(found.map(({ sourcePath, sourceKind }) => [sourcePath, kindOf(sourceKind)])).toEqual([
      ['.claude/agents/reviewer.md', 'agent'],
      ['.claude/skills/reviewer/SKILL.md', 'skill'],
    ])
  })
})

describe('inspect', () => {
  it('finds what each convention defines', () => {
    const { found, skipped } = inspect([
      { path: '.claude/agents/planner.md', content: 'Plan.' },
      { path: '.claude/skills/deploy/SKILL.md', content: 'Ship.' },
      { path: 'AGENTS.md', content: '# House rules' },
      { path: 'bot/agent.yaml', content: 'name: Bot' },
      { path: '.github/agents/triage.agent.md', content: 'Sort.' },
      { path: '.cursor/rules/style.mdc', content: 'Tabs.' },
    ])
    expect(found.map(({ definition }) => definition.sourceKind).sort()).toEqual([...SOURCE_KINDS].sort())
    expect(skipped).toEqual([])
  })

  it('names the files that define the same thing again, in the order of preference', () => {
    const { found } = inspect([
      { path: '.cursor/rules/reviewer.mdc', content: 'Cursor.' },
      { path: '.github/agents/reviewer.agent.md', content: 'Copilot.' },
      { path: '.claude/agents/reviewer.md', content: 'Claude.' },
      { path: '.claude/skills/reviewer/SKILL.md', content: 'Skill.' },
    ])
    const paths = found.map(({ definition, duplicates }) => [
      definition.sourcePath,
      duplicates.map(({ sourcePath }) => sourcePath),
    ])
    expect(paths).toEqual([
      ['.claude/agents/reviewer.md', ['.github/agents/reviewer.agent.md', '.cursor/rules/reviewer.mdc']],
      ['.claude/skills/reviewer/SKILL.md', []],
    ])
  })

  it('keeps the files that cannot be parsed apart, and never merges them', () => {
    const { found, skipped } = inspect([
      { path: 'b/agent.yaml', content: 'name: [' },
      { path: 'a/agent.yaml', content: 'name: [' },
      { path: '.claude/agents/ok.md', content: 'Fine.' },
    ])
    expect(found).toHaveLength(1)
    expect(skipped.map(({ sourcePath }) => sourcePath)).toEqual(['a/agent.yaml', 'b/agent.yaml'])
  })
})
