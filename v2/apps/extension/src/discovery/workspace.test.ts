import type { WorkspaceFolder } from 'vscode'
import { afterEach, expect, it } from 'vitest'
import { openFolders, workspace } from '../testing/vscode.js'
import { scanFolder } from './workspace.js'

const md = (fields: string, body = 'Do it.') => `---\n${fields}\n---\n\n${body}\n`
const scan = (files: Record<string, string | Uint8Array>) =>
  scanFolder(openFolders({ app: files })[0] as unknown as WorkspaceFolder)

afterEach(() => void openFolders())

it('finds the definitions of every convention, and nothing else', async () => {
  const { found, unreadable } = await scan({
    '.claude/agents/reviewer.md': md('name: Reviewer\ndescription: Reviews'),
    '.claude/skills/deploy/SKILL.md': md('description: Deploys'),
    '.github/agents/triage.agent.md': md('description: Sorts'),
    'AGENTS.md': '# House rules\n\nBe kind.',
    'bots/agent.yaml': 'name: Bot\ndescription: Helps\ninstructions: Help.',
    '.cursor/rules/style.mdc': md('description: Style'),
    'README.md': '# No',
    '.claude/settings.json': '{}',
  })
  expect(found.map(({ definition }) => [definition.sourceKind, definition.name, definition.sourcePath])).toEqual([
    ['claude-agent', 'Reviewer', '.claude/agents/reviewer.md'],
    ['claude-skill', 'deploy', '.claude/skills/deploy/SKILL.md'],
    ['cursor-rules', 'style', '.cursor/rules/style.mdc'],
    ['copilot-agent', 'triage', '.github/agents/triage.agent.md'],
    ['agents-md', 'House rules', 'AGENTS.md'],
    ['agent-yaml', 'Bot', 'bots/agent.yaml'],
  ])
  expect(unreadable).toEqual([])
})

it('leaves out copies in packages, build output and worktrees', async () => {
  const { found } = await scan({
    'node_modules/pkg/AGENTS.md': '# Package',
    'dist/AGENTS.md': '# Built',
    '.claude/worktrees/fix/AGENTS.md': '# Copy',
    'web/AGENTS.md': '# Web',
  })
  expect(found.map(({ definition }) => definition.sourcePath)).toEqual(['web/AGENTS.md'])
})

it('says why a file cannot be used', async () => {
  const { found, unreadable } = await scan({
    '.claude/agents/broken.md': md('name: ['),
    'agent.yaml': '- a list',
    '.claude/agents/latin.md': new Uint8Array([0x63, 0x61, 0x66, 0xe9]),
    '.claude/agents/binary.md': new Uint8Array([1, 0, 2]),
    '.claude/agents/huge.md': 'x'.repeat(1024 * 1024 + 1),
    '.claude/agents/ok.md': 'Fine.',
  })
  expect(found).toHaveLength(1)
  expect(unreadable).toEqual([
    { path: '.claude/agents/binary.md', sourceKind: 'claude-agent', issue: 'The file is not text.' },
    { path: '.claude/agents/broken.md', sourceKind: 'claude-agent', issue: 'The YAML of the file could not be read.' },
    { path: '.claude/agents/huge.md', sourceKind: 'claude-agent', issue: 'The file is over 1 MiB.' },
    { path: '.claude/agents/latin.md', sourceKind: 'claude-agent', issue: 'The file is not UTF-8 text.' },
    { path: 'agent.yaml', sourceKind: 'agent-yaml', issue: 'The YAML of the file could not be read.' },
  ])
})

it('goes on when a file cannot be opened', async () => {
  workspace.fs.readFile.mockRejectedValueOnce(new Error('EACCES'))
  const { found, unreadable } = await scan({ 'AGENTS.md': '# Rules' })
  expect(found).toEqual([])
  expect(unreadable).toMatchObject([{ path: 'AGENTS.md', issue: 'The file could not be opened.' }])
})
