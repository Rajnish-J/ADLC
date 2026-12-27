// The "Stories" view: the stories of the person, then each project with its board. It follows what others change.
import type { PlatformEvent, ProjectDetails, Story } from '@adlc/contracts'
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { storyPage } from '../links.js'
import { PlatformError } from '../platform/client.js'
import type { ConnectionState } from '../platform/connection.js'
import { openPage, withPlatform, type PlatformAccess } from '../signIn.js'

export const STORIES_VIEW_ID = 'adlc.stories'
/** Decides which welcome text the empty view shows. */
export const CONNECTED_CONTEXT = 'adlc.connected'
/** Changes come in groups. */
const REFRESH_DELAY_MS = 250

export type StoryNode =
  | { type: 'mine'; stories: Story[] }
  | { type: 'project'; project: ProjectDetails['project'] }
  | { type: 'column'; name: string; id: string; stories: Story[] }
  | { type: 'story'; story: Story; parent: string }
  | { type: 'problem'; message: string }

const PRIORITY_ICONS: Partial<Record<Story['priority'], string>> = { critical: 'flame', high: 'arrow-up' }

export class StoryTree implements vscode.TreeDataProvider<StoryNode> {
  private readonly changed = new vscode.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changed.event
  private timer: NodeJS.Timeout | undefined
  private isConnected = false

  constructor(private readonly connection: PlatformAccess['connection']) {}

  update({ status }: ConnectionState): void {
    // While the platform is away, or being checked, the view keeps what it shows.
    if (status === 'offline' || status === 'connecting') return
    const isConnected = status === 'connected'
    if (isConnected === this.isConnected) return
    this.isConnected = isConnected
    void vscode.commands.executeCommand('setContext', CONNECTED_CONTEXT, isConnected)
    this.refresh()
  }

  onEvent({ type }: PlatformEvent): void {
    if (type !== 'ready' && type !== 'story.changed' && type !== 'project.changed') return
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.refresh(), REFRESH_DELAY_MS)
  }

  refresh(): void {
    this.changed.fire()
  }

  dispose(): void {
    clearTimeout(this.timer)
    this.changed.dispose()
  }

  async getChildren(node?: StoryNode): Promise<StoryNode[]> {
    if (!this.isConnected) return []
    try {
      if (!node) return await this.top()
      if (node.type === 'project') return await this.columns(node.project.key)
    } catch (error) {
      const message = error instanceof PlatformError ? error.message : 'The stories could not be read.'
      return [{ type: 'problem', message }]
    }
    if (node.type !== 'mine' && node.type !== 'column') return []
    const parent = node.type === 'mine' ? 'mine' : node.id
    return node.stories.map((story) => ({ type: 'story', story, parent }))
  }

  private async top(): Promise<StoryNode[]> {
    const [{ stories }, { projects }] = await this.connection.call((client) =>
      Promise.all([client.myStories(), client.projects()]),
    )
    if (projects.length === 0) return []
    const open = stories.filter(({ status }) => status !== 'done')
    return [
      { type: 'mine', stories: open },
      ...projects.map(({ project }): StoryNode => ({ type: 'project', project })),
    ]
  }

  private async columns(key: string): Promise<StoryNode[]> {
    const { board, stories } = await this.connection.call((client) => client.board(key))
    return board.columns.map(({ status, name }) => ({
      type: 'column',
      name,
      id: `${key}/${status}`,
      stories: stories.filter((story) => story.status === status),
    }))
  }

  // Every text is plain, so that nothing people wrote is read as Markdown. The ids keep open what was open.
  getTreeItem(node: StoryNode): vscode.TreeItem {
    const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState
    if (node.type === 'mine') {
      const item = new vscode.TreeItem('Assigned to me', node.stories.length > 0 ? Expanded : None)
      item.id = 'mine'
      item.description = node.stories.length > 0 ? String(node.stories.length) : 'nothing'
      item.iconPath = new vscode.ThemeIcon('account')
      return item
    }
    if (node.type === 'project') {
      const item = new vscode.TreeItem(node.project.key, Collapsed)
      item.id = `project/${node.project.key}`
      item.description = node.project.name
      item.iconPath = new vscode.ThemeIcon('project')
      return item
    }
    if (node.type === 'column') {
      const item = new vscode.TreeItem(node.name, node.stories.length > 0 ? Collapsed : None)
      item.id = node.id
      item.description = String(node.stories.length)
      return item
    }
    if (node.type === 'problem') {
      const item = new vscode.TreeItem(node.message, None)
      item.tooltip = node.message
      item.iconPath = new vscode.ThemeIcon('warning', new vscode.ThemeColor('problemsWarningIcon.foreground'))
      return item
    }
    const { story, parent } = node
    const item = new vscode.TreeItem(story.key, None)
    item.id = `${parent}/${story.key}`
    item.description = story.title
    item.contextValue = 'story'
    item.tooltip = [
      `${story.key} ${story.title}`,
      `Priority: ${story.priority}`,
      ...(story.assignee ? [`Assigned to ${story.assignee.displayName}`] : []),
      ...(story.isBlocked ? [`Blocked${story.blockedReason ? `: ${story.blockedReason}` : ''}`] : []),
    ].join('\n')
    item.iconPath = new vscode.ThemeIcon(story.isBlocked ? 'error' : (PRIORITY_ICONS[story.priority] ?? 'note'))
    item.command = { command: COMMANDS.openStory, title: 'Open story', arguments: [node] }
    return item
  }
}

export function registerStories(access: PlatformAccess): { tree: StoryTree; disposables: vscode.Disposable[] } {
  const tree = new StoryTree(access.connection)
  const openStory = async (node?: Extract<StoryNode, { type: 'story' }>) => {
    // Without a story it was not started from the view.
    if (!node) return void (await vscode.commands.executeCommand(`${STORIES_VIEW_ID}.focus`))
    await withPlatform(
      access,
      'open the story',
      async (webUrl) => void (await openPage(storyPage(webUrl, node.story.key))),
    )
  }
  return {
    tree,
    disposables: [
      tree,
      vscode.window.registerTreeDataProvider(STORIES_VIEW_ID, tree),
      vscode.commands.registerCommand(COMMANDS.openStory, openStory),
      vscode.commands.registerCommand(COMMANDS.refreshStories, () => tree.refresh()),
    ],
  }
}
