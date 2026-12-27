// The problems of definition files, in the Problems panel.
import { PLATFORM_NAME } from '@adlc/core'
import { kindOf } from '@adlc/core/discovery'
import * as vscode from 'vscode'
import type { FolderScan } from './workspace.js'

const { Error: Unusable, Warning, Information } = vscode.DiagnosticSeverity

export function showProblems(collection: vscode.DiagnosticCollection, scans: readonly FolderScan[]): void {
  collection.clear()
  for (const { folder, found, unreadable } of scans) {
    const report = (path: string, messages: string[], severity: vscode.DiagnosticSeverity) => {
      if (messages.length === 0) return
      const diagnostics = messages.map((message) => {
        const diagnostic = new vscode.Diagnostic(new vscode.Range(0, 0, 0, 0), message, severity)
        diagnostic.source = PLATFORM_NAME
        return diagnostic
      })
      collection.set(vscode.Uri.joinPath(folder.uri, path), diagnostics)
    }
    for (const { path, issue } of unreadable) report(path, [issue], Unusable)
    for (const { definition, duplicates } of found) {
      report(definition.sourcePath, definition.issues, Warning)
      for (const { raw, sourcePath } of duplicates) {
        // A copy with the same text loses nothing.
        if (raw === definition.raw) continue
        const kind = kindOf(definition.sourceKind)
        const message = `Not used: ${definition.sourcePath} defines the ${kind} "${definition.name}" too.`
        report(sourcePath, [message], Information)
      }
    }
  }
}
