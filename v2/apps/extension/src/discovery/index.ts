// Discovery in VS Code: the view, the problems, and the commands to refresh and to sync.
import * as vscode from 'vscode'
import { COMMANDS } from '../commands.js'
import { showProblems } from './diagnostics.js'
import { Discovery } from './discovery.js'
import { syncCatalog, type SyncDeps } from './sync.js'
import { DefinitionTree } from './tree.js'

export const VIEW_ID = 'adlc.definitions'

export function registerDiscovery(deps: Omit<SyncDeps, 'discovery'>): vscode.Disposable[] {
  const problems = vscode.languages.createDiagnosticCollection('adlc')
  const discovery = new Discovery((scans) => {
    showProblems(problems, scans)
    tree.update()
  })
  const tree = new DefinitionTree(discovery)
  void discovery.update()
  return [
    discovery,
    problems,
    tree,
    vscode.window.registerTreeDataProvider(VIEW_ID, tree),
    vscode.commands.registerCommand(COMMANDS.refreshDefinitions, () => discovery.update()),
    vscode.commands.registerCommand(COMMANDS.syncCatalog, () => syncCatalog({ ...deps, discovery })),
  ]
}
