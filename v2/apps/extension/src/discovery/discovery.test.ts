// The view and the Problems panel, from the files to what VS Code is given.
import type { ExtensionContext } from 'vscode'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { activate } from '../extension.js'
import * as vscode from '../testing/vscode.js'
import { SCAN_DELAY_MS } from './discovery.js'
import type { DefinitionTree, TreeNode } from './tree.js'

const { commands, openFolders, problems, treeProviders, window, workspace, writeFile } = vscode
const md = (description: string, body = 'Do it.') => `---\ndescription: ${description}\n---\n\n${body}\n`

let context: ReturnType<typeof vscode.fakeContext>
beforeEach(() => {
  vi.useFakeTimers()
  context = vscode.fakeContext()
})
afterEach(() => {
  for (const item of context.subscriptions) item.dispose()
  openFolders()
  vi.useRealTimers()
  vi.clearAllMocks()
})

function start(folders: Parameters<typeof openFolders>[0]): DefinitionTree {
  openFolders(folders)
  activate(context as unknown as ExtensionContext)
  return treeProviders.get('adlc.definitions') as DefinitionTree
}

/** The tree as text: a line per item, indented by its level. */
async function lines(tree: DefinitionTree, node?: TreeNode, indent = ''): Promise<string[]> {
  const result: string[] = []
  for (const child of await tree.getChildren(node)) {
    const { label, description } = tree.getTreeItem(child)
    result.push(`${indent}${[label, description].filter(Boolean).join(' | ')}`)
    result.push(...(await lines(tree, child, `${indent}  `)))
  }
  return result
}
const settle = () => vi.advanceTimersByTimeAsync(SCAN_DELAY_MS)
const shown = () =>
  Object.fromEntries([...problems].map(([path, list]) => [path, list.map((one) => [one.severity, one.message])]))

describe('the view', () => {
  it('groups by source, and shows what is known about each definition', async () => {
    const tree = start({
      app: {
        '.claude/agents/reviewer.md':
          '---\nname: Reviewer\ndescription: Reviews\ntools: Read, Grep\nmodel: opus\nstage: review\n---\nLook.',
        '.github/agents/reviewer.agent.md': md('Reviews too'),
        '.claude/skills/deploy/SKILL.md': md('Deploys'),
        '.claude/agents/broken.md': '---\nname: [\n---\n',
        'AGENTS.md': '# Rules\n\nBe kind.',
      },
    })
    expect(await lines(tree)).toEqual([
      'Claude agents | 2',
      '  Reviewer | Reviews',
      '    Description | Reviews',
      '    File | .claude/agents/reviewer.md',
      '    Stage | review',
      '    Tools | Read, Grep',
      '    Model | opus',
      '    Also in | .github/agents/reviewer.agent.md',
      '  .claude/agents/broken.md | The YAML of the file could not be read.',
      'Claude skills | 1',
      '  deploy | Deploys',
      '    Description | Deploys',
      '    File | .claude/skills/deploy/SKILL.md',
      'AGENTS.md | 1',
      '  Rules',
      '    File | AGENTS.md',
      '    Problem | The description is missing.',
    ])
  })

  it('opens the file, and marks problems', async () => {
    const tree = start({ app: { 'AGENTS.md': '# Rules', '.claude/agents/ok.md': md('Fine'), 'agent.yaml': '[' } })
    const items = []
    for (const source of await tree.getChildren()) {
      for (const entry of await tree.getChildren(source)) items.push(tree.getTreeItem(entry))
    }
    const icons = items.map(({ iconPath }) => (iconPath as vscode.ThemeIcon).id)
    expect(icons).toEqual(['robot', 'warning', 'error'])
    expect(items[0]!.command).toMatchObject({ command: 'vscode.open' })
    expect(String(items[0]!.command!.arguments![0])).toBe('file:///C:/work/app/.claude/agents/ok.md')
  })

  it('is empty without a folder or definitions, so that VS Code shows its welcome text', async () => {
    expect(await lines(start({}))).toEqual([])
    openFolders({ app: { 'README.md': 'No.' } })
    await settle()
    expect(await lines(treeProviders.get('adlc.definitions') as DefinitionTree)).toEqual([])
  })

  it('names the folder when several are open, and keeps their definitions apart', async () => {
    const files = { '.claude/agents/a.md': md('Same') }
    expect((await lines(start({ api: files, web: files }))).filter((line) => /^ {2}\S/.test(line))).toEqual([
      '  a | api · Same',
      '  a | web · Same',
    ])
  })
})

describe('the Problems panel', () => {
  it('has an error for a file that cannot be used, a warning for what is missing, and a note for what is not used', async () => {
    start({
      app: {
        '.claude/agents/broken.md': '---\nname: [\n---\n',
        '.claude/agents/ok.md': md('Fine'),
        '.cursor/rules/ok.mdc': md('Other text'),
        '.github/agents/ok.agent.md': md('Fine'),
        'AGENTS.md': '# Rules\n\nBe kind.',
      },
    })
    await settle()
    expect(shown()).toEqual({
      '/C:/work/app/.claude/agents/broken.md': [[0, 'The YAML of the file could not be read.']],
      '/C:/work/app/.cursor/rules/ok.mdc': [[2, 'Not used: .claude/agents/ok.md defines the agent "ok" too.']],
      '/C:/work/app/AGENTS.md': [[1, 'The description is missing.']],
    })
  })

  it('forgets a problem once the file is fixed', async () => {
    start({ app: { 'agent.yaml': 'name: [' } })
    await settle()
    expect(problems.size).toBe(1)
    writeFile('app/agent.yaml', 'name: Bot\ndescription: Helps\nprompt: Help.')
    await settle()
    expect(problems.size).toBe(0)
  })
})

describe('keeping up', () => {
  it('scans once for many changes, and not for other files', async () => {
    const tree = start({ app: {} })
    await settle()
    workspace.findFiles.mockClear()
    writeFile('app/src/index.ts', '')
    await settle()
    expect(workspace.findFiles).not.toHaveBeenCalled()
    for (const name of ['a', 'b', 'c']) writeFile(`app/.claude/agents/${name}.md`, md('New'))
    await settle()
    expect(workspace.findFiles).toHaveBeenCalledOnce()
    expect((await lines(tree))[0]).toBe('Claude agents | 3')
  })

  it('notices when a file or a whole folder is deleted', async () => {
    const tree = start({
      app: { '.claude/agents/a.md': md('A'), '.claude/skills/b/SKILL.md': md('B'), 'AGENTS.md': '# C' },
    })
    await settle()
    writeFile('app/AGENTS.md', null)
    await settle()
    expect((await lines(tree)).join()).not.toContain('AGENTS.md')
    writeFile('app/.claude', null)
    await settle()
    expect(await lines(tree)).toEqual([])
  })

  it('follows the folders that are open', async () => {
    const tree = start({ app: { 'AGENTS.md': '# One' } })
    openFolders({ other: { 'AGENTS.md': '# Two' } })
    await settle()
    expect((await lines(tree))[1]).toBe('  Two')
    writeFile('other/AGENTS.md', '# Three')
    await settle()
    expect((await lines(tree))[1]).toBe('  Three')
  })

  it('refreshes on command, and keeps what it had when the search fails', async () => {
    const tree = start({ app: { 'AGENTS.md': '# Rules' } })
    await settle()
    workspace.findFiles.mockClear().mockRejectedValueOnce(new Error('search failed'))
    await commands.executeCommand('adlc.refreshDefinitions')
    expect(window.showErrorMessage).toHaveBeenCalledOnce()
    expect(await lines(tree)).not.toEqual([])
    await commands.executeCommand('adlc.refreshDefinitions')
    expect(workspace.findFiles).toHaveBeenCalledTimes(2)
  })
})
