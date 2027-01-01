// Changes files through VS Code, so that open editors follow and undo works.
import * as vscode from 'vscode'
import type { Editor, Step } from './changes.js'

/** Windows does not mind capitals, and a file can be open under another spelling. */
const nameOf = (uri: vscode.Uri) => (process.platform === 'win32' ? uri.toString().toLowerCase() : uri.toString())
const isSame = (a: vscode.Uri, full: string) => a.scheme === 'file' && nameOf(vscode.Uri.file(full)) === nameOf(a)
const documentOf = (full: string) => vscode.workspace.textDocuments.find(({ uri }) => isSame(uri, full))

/** The part that differs, so that the cursor and the folded parts of an open editor stay. */
function difference(before: string, after: string): { from: number; to: number; text: string } {
  const most = Math.min(before.length, after.length)
  let from = 0
  while (from < most && before[from] === after[from]) from++
  let back = 0
  while (back < most - from && before[before.length - 1 - back] === after[after.length - 1 - back]) back++
  return { from, to: before.length - back, text: after.slice(from, after.length - back) }
}

export const vscodeEditor: Editor = {
  unsaved(full) {
    const document = documentOf(full)
    return document?.isDirty ? document.getText() : null
  },

  async apply(steps) {
    const edit = new vscode.WorkspaceEdit()
    const changed: vscode.TextDocument[] = []
    const exact: Extract<Step, { type: 'write' }>[] = []
    for (const step of steps) {
      const uri = vscode.Uri.file(step.full)
      if (step.type === 'delete') edit.deleteFile(uri)
      else if (step.type === 'move') edit.renameFile(uri, vscode.Uri.file(step.to), { overwrite: step.overwrite })
      else if (step.isExact) exact.push(step)
      else if (step.isNew) edit.createFile(uri, { contents: step.bytes })
      else {
        // An open document keeps its encoding. The others are opened with the one that the file has.
        const document =
          documentOf(step.full) ?? (await vscode.workspace.openTextDocument(uri, { encoding: step.encoding }))
        const { from, to, text } = difference(document.getText(), step.text)
        edit.replace(uri, new vscode.Range(document.positionAt(from), document.positionAt(to)), text)
        changed.push(document)
      }
    }
    if (edit.size > 0 && !(await vscode.workspace.applyEdit(edit, { isRefactoring: false }))) return false
    for (const document of changed) if (!(await document.save())) return false
    for (const { full, bytes } of exact) await vscode.workspace.fs.writeFile(vscode.Uri.file(full), bytes)
    return true
  },
}
