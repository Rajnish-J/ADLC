// The tools that the coding agent has on this computer: files, search, code, commands and git.
import { CodeReader } from './code.js'
import type { Disk, Editor } from './changes.js'
import { AgentFolder } from './paths.js'
import type { EndedCommand, Shell } from './shell.js'
import type { AgentTool } from './tool.js'
import { codeTools } from './tools/code.js'
import { commandTools } from './tools/commands.js'
import { fileTools } from './tools/files.js'
import { gitTools } from './tools/git.js'
import { projectTools } from './tools/project.js'
import { searchTools } from './tools/search.js'

/** The computer, as the agent reaches it. */
export interface Computer {
  /** The open folder. */
  root: string
  editor: Editor
  /** The program, as the Git extension of VS Code found it. */
  git: () => Promise<string | null>
}

/** What the rules say about the work, and who hears about the commands. */
export interface Watch {
  /** Why a file or a command is against a rule. Null when nothing is. The path is from the open folder. */
  refusal(wanted: { path: string } | { command: string }): string | null
  ran?(command: string): void
  ended?(ended: EndedCommand): void
}

export interface OwnTools {
  tools: AgentTool[]
  shell: Shell
}

export async function ownTools({ root, editor, git }: Computer, watch: Watch): Promise<OwnTools> {
  const folder = await AgentFolder.open(root)
  const disk: Disk = { folder, editor, forbids: (path) => watch.refusal({ path }) }
  const shell: Shell = {
    folder,
    git,
    forbids: (command) => watch.refusal({ command }),
    ran: (command) => watch.ran?.(command),
    ended: (ended) => watch.ended?.(ended),
  }
  const reader = new CodeReader(disk, git)
  const tools = [
    ...fileTools(disk),
    ...searchTools({ folder, git }),
    ...codeTools(reader),
    ...projectTools(reader),
    ...commandTools(shell),
    ...gitTools(shell),
  ]
  return { tools, shell }
}
