// The "Environment" view: the services of this window, the last check, and the folders that were made for environments.
import type { CheckItem } from '@adlc/contracts'
import * as vscode from 'vscode'
import type { MadeFolder } from '../runs/restore.js'
import type { EnvironmentDesk, EnvironmentState } from './desk.js'

export const ENVIRONMENT_VIEW_ID = 'adlc.environment'

export type EnvironmentNode =
  | { type: 'services'; state: EnvironmentState }
  | { type: 'service'; service: EnvironmentState['services'][number] }
  | { type: 'check'; items: CheckItem[]; checkedAt: string }
  | { type: 'item'; item: CheckItem }
  | { type: 'fix'; text: string }
  | { type: 'folders'; folders: MadeFolder[] }
  | { type: 'folder'; made: MadeFolder }

const CHECK_ICONS: Record<CheckItem['status'], [id: string, color?: string]> = {
  ok: ['pass', 'testing.iconPassed'],
  missing: ['error', 'problemsErrorIcon.foreground'],
  problem: ['error', 'problemsErrorIcon.foreground'],
  note: ['info'],
}
const SERVICE_ICONS: Record<EnvironmentState['status'], [id: string, color?: string]> = {
  starting: ['sync~spin'],
  running: ['pass', 'testing.iconPassed'],
  failed: ['error', 'problemsErrorIcon.foreground'],
  stopped: ['circle-outline'],
}
const icon = ([id, color]: [id: string, color?: string]) =>
  new vscode.ThemeIcon(id, color ? new vscode.ThemeColor(color) : undefined)

/** `Everything is there`, or what is not. */
export function checkSummary(items: readonly CheckItem[]): string {
  const count = items.filter(({ status }) => status === 'missing' || status === 'problem').length
  if (count === 0) return 'Everything is there'
  return count === 1 ? '1 thing to fix' : `${count} things to fix`
}

export class EnvironmentTree implements vscode.TreeDataProvider<EnvironmentNode> {
  private readonly changed = new vscode.EventEmitter<void>()
  readonly onDidChangeTreeData = this.changed.event

  constructor(private readonly desk: Pick<EnvironmentDesk, 'state' | 'lastCheck' | 'ownFolders'>) {}

  refresh(): void {
    this.changed.fire()
  }

  dispose(): void {
    this.changed.dispose()
  }

  getChildren(node?: EnvironmentNode): EnvironmentNode[] {
    if (!node) {
      const { state, lastCheck } = this.desk
      const folders = this.desk.ownFolders()
      return [
        ...(state ? [{ type: 'services' as const, state }] : []),
        ...(lastCheck ? [{ type: 'check' as const, ...lastCheck }] : []),
        ...(folders.length > 0 ? [{ type: 'folders' as const, folders }] : []),
      ]
    }
    if (node.type === 'services') return node.state.services.map((service) => ({ type: 'service', service }))
    if (node.type === 'check') return node.items.map((item) => ({ type: 'item', item }))
    if (node.type === 'folders') return node.folders.map((made) => ({ type: 'folder', made }))
    return node.type === 'item' && node.item.fix ? [{ type: 'fix', text: node.item.fix }] : []
  }

  // Every text is plain, so that nothing from the repository is read as Markdown.
  getTreeItem(node: EnvironmentNode): vscode.TreeItem {
    const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState
    switch (node.type) {
      case 'services': {
        const item = new vscode.TreeItem('Services', Expanded)
        item.id = 'services'
        item.description = node.state.status
        return item
      }
      case 'service': {
        const { name, port, status } = node.service
        const item = new vscode.TreeItem(name, None)
        item.id = `service/${name}`
        item.description = port === null ? status : `${status}, port ${port}`
        item.iconPath = icon(SERVICE_ICONS[status])
        item.contextValue = 'service'
        return item
      }
      case 'check': {
        const item = new vscode.TreeItem('Last check', Expanded)
        item.id = 'check'
        item.description = checkSummary(node.items)
        item.tooltip = `Checked at ${new Date(node.checkedAt).toLocaleTimeString()}`
        return item
      }
      case 'item': {
        const { kind, name, status, detail, fix } = node.item
        // What has to be done is seen at once.
        const isOpen = status === 'missing' || status === 'problem'
        const item = new vscode.TreeItem(name, fix ? (isOpen ? Expanded : Collapsed) : None)
        item.id = `check/${kind}/${name}`
        item.description = detail ?? ''
        item.tooltip = [`${name}: ${detail ?? status}`, fix].filter(Boolean).join('\n')
        item.iconPath = icon(CHECK_ICONS[status])
        return item
      }
      case 'fix': {
        const item = new vscode.TreeItem(node.text, None)
        item.tooltip = node.text
        item.iconPath = new vscode.ThemeIcon('lightbulb')
        return item
      }
      case 'folders': {
        const item = new vscode.TreeItem('Environments of their own', Collapsed)
        item.id = 'folders'
        item.description = String(node.folders.length)
        return item
      }
      case 'folder': {
        const { path, branch } = node.made
        const item = new vscode.TreeItem(branch, None)
        item.id = `folder/${path}`
        item.tooltip = path
        item.iconPath = new vscode.ThemeIcon('folder')
        item.contextValue = 'ownEnvironment'
        return item
      }
    }
  }
}

export function showEnvironment(
  item: vscode.StatusBarItem,
  { state, lastCheck }: Pick<EnvironmentDesk, 'state' | 'lastCheck'>,
): void {
  const isWarning = state?.status === 'failed' || (!state && !!lastCheck && !isFine(lastCheck.items))
  item.backgroundColor = isWarning ? new vscode.ThemeColor('statusBarItem.warningBackground') : undefined
  item.command = `${ENVIRONMENT_VIEW_ID}.focus`
  if (state && state.status !== 'stopped') {
    const places = state.services.map(({ name, port, status }) => `${name}: ${status}${port ? `, port ${port}` : ''}`)
    item.text = {
      starting: '$(sync~spin) Services are starting',
      running: `$(server-process) ${state.services.length === 1 ? '1 service' : `${state.services.length} services`}`,
      failed: '$(warning) A service ended',
    }[state.status]
    const shared = state.sharesDatabase ? ['Another run on this computer uses the same database'] : []
    item.tooltip = [...places, ...shared, 'Click to see the environment'].join('\n')
    return item.show()
  }
  if (!lastCheck || isFine(lastCheck.items)) return item.hide()
  item.text = `$(warning) Environment: ${checkSummary(lastCheck.items)}`
  item.tooltip = 'Click to see what the project needs'
  item.show()
}

const isFine = (items: readonly CheckItem[]) =>
  !items.some(({ status }) => status === 'missing' || status === 'problem')
