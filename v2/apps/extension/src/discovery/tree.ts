// The "Agents and Skills" view: the source, then the definitions found there, then what is known about each.
import { SOURCE_KINDS, SOURCE_LABELS, type Found, type SourceKind } from '@adlc/core/discovery'
import * as vscode from 'vscode'
import type { Discovery } from './discovery.js'
import type { FolderScan, UnreadableFile } from './workspace.js'

export type TreeNode =
  | { type: 'source'; kind: SourceKind; entries: EntryNode[] }
  | EntryNode
  | { type: 'detail'; label: string; value: string; icon: string }

type EntryNode = (
  | { type: 'definition'; found: Found }
  /** A file that cannot be used. */
  | { type: 'unreadable'; file: UnreadableFile }
) & {
  uri: vscode.Uri
  /** Its name, when more than one folder is open. */
  folder: string | null
}
type DetailNode = Extract<TreeNode, { type: 'detail' }>

const kindOfEntry = (entry: EntryNode) =>
  entry.type === 'definition' ? entry.found.definition.sourceKind : entry.file.sourceKind

function sourceNodes(scans: readonly FolderScan[]): TreeNode[] {
  const entries = scans.flatMap(({ folder, found, unreadable }): EntryNode[] => {
    const at = (path: string) => ({
      uri: vscode.Uri.joinPath(folder.uri, path),
      folder: scans.length > 1 ? folder.name : null,
    })
    return [
      ...found.map((one) => ({ type: 'definition' as const, found: one, ...at(one.definition.sourcePath) })),
      ...unreadable.map((file) => ({ type: 'unreadable' as const, file, ...at(file.path) })),
    ]
  })
  return SOURCE_KINDS.map((kind) => ({
    type: 'source' as const,
    kind,
    entries: entries.filter((entry) => kindOfEntry(entry) === kind),
  })).filter((source) => source.entries.length > 0)
}

function detailNodes({ definition, duplicates }: Found): DetailNode[] {
  const detail = (label: string, value: string | null, icon: string): DetailNode[] =>
    value ? [{ type: 'detail', label, value, icon }] : []
  return [
    ...detail('Description', definition.description, 'note'),
    ...detail('File', definition.sourcePath, 'file'),
    ...detail('Stage', definition.stage, 'milestone'),
    ...detail('Tools', definition.tools.join(', '), 'tools'),
    ...detail('Model', definition.model, 'symbol-misc'),
    ...duplicates.flatMap(({ sourcePath }) => detail('Also in', sourcePath, 'references')),
    ...definition.issues.flatMap((issue) => detail('Problem', issue, 'warning')),
  ]
}

export class DefinitionTree implements vscode.TreeDataProvider<TreeNode> {
  private readonly changed = new vscode.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changed.event

  constructor(private readonly discovery: Pick<Discovery, 'scans'>) {}

  update(): void {
    this.changed.fire()
  }

  dispose(): void {
    this.changed.dispose()
  }

  /** The view shows progress until the first scan is done. */
  async getChildren(node?: TreeNode): Promise<TreeNode[]> {
    if (!node) return sourceNodes(await this.discovery.scans())
    if (node.type === 'source') return node.entries
    return node.type === 'definition' ? detailNodes(node.found) : []
  }

  // Every text is plain, so that nothing in a file is read as Markdown.
  getTreeItem(node: TreeNode): vscode.TreeItem {
    const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState
    if (node.type === 'source') {
      const item = new vscode.TreeItem(SOURCE_LABELS[node.kind], Expanded)
      item.description = String(node.entries.length)
      return item
    }
    if (node.type === 'detail') {
      const item = new vscode.TreeItem(node.label, None)
      item.description = node.value
      item.tooltip = node.value
      item.iconPath = new vscode.ThemeIcon(node.icon)
      return item
    }
    const { folder } = node
    const withFolder = (text: string) => [folder, text].filter(Boolean).join(' · ')
    let item: vscode.TreeItem
    if (node.type === 'definition') {
      const { name, description, sourcePath, sourceKind, issues } = node.found.definition
      item = new vscode.TreeItem(name || sourcePath, Collapsed)
      item.description = withFolder(description)
      item.tooltip = [sourcePath, ...issues].join('\n')
      const icon = sourceKind === 'claude-skill' ? 'lightbulb' : 'robot'
      item.iconPath =
        issues.length > 0
          ? new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'))
          : new vscode.ThemeIcon(icon)
    } else {
      const { path, issue } = node.file
      item = new vscode.TreeItem(path, None)
      item.description = withFolder(issue)
      item.tooltip = [path, issue].join('\n')
      item.iconPath = new vscode.ThemeIcon('error', new vscode.ThemeColor('problemsErrorIcon.foreground'))
    }
    item.command = { command: 'vscode.open', title: 'Open file', arguments: [node.uri] }
    return item
  }
}
