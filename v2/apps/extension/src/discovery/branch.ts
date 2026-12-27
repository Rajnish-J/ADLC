// The branch a folder is on, from the Git extension that comes with VS Code.
import { BranchNameSchema } from '@adlc/contracts'
import * as vscode from 'vscode'

/** The part of its API this extension uses. */
interface GitExtension {
  getAPI(version: 1): {
    git?: { path?: string }
    getRepository(uri: vscode.Uri): { state: { HEAD?: { name?: string } } } | null
  }
}

/** For a folder without git, without a branch, or with git switched off. */
export const NO_BRANCH = 'workspace'

export async function branchOf(folder: vscode.WorkspaceFolder): Promise<string> {
  try {
    const git = await vscode.extensions.getExtension<GitExtension>('vscode.git')?.activate()
    const name = git?.getAPI(1).getRepository(folder.uri)?.state.HEAD?.name
    return BranchNameSchema.safeParse(name).data ?? NO_BRANCH
  } catch {
    return NO_BRANCH
  }
}

/** Where git is. The Git extension found and checked it. Null without that extension. */
export async function gitPath(): Promise<string | null> {
  try {
    const git = await vscode.extensions.getExtension<GitExtension>('vscode.git')?.activate()
    return git?.getAPI(1).git?.path ?? null
  } catch {
    return null
  }
}
