// The coding agents that can work on a run in VS Code, and how each is reached.

export interface Harness {
  /** As workflows name it. */
  id: string
  label: string
  /** The extension that brings it. */
  extensionId: string
  /** `mcp`: it calls the tools of the run. `files`: it reads its steps from files, and writes the results to files. */
  connection: 'mcp' | 'files'
  /**
   * It reads the list of tools again when the server says that it changed. Only for those known to do so: the others get
   * every group from the start, because they would never see one that comes later.
   */
  refreshesTools?: true
}

export const HARNESSES: readonly Harness[] = [
  {
    id: 'claude-code',
    label: 'Claude Code',
    extensionId: 'anthropic.claude-code',
    connection: 'mcp',
    refreshesTools: true,
  },
  { id: 'copilot', label: 'GitHub Copilot', extensionId: 'GitHub.copilot-chat', connection: 'mcp' },
  { id: 'codex', label: 'Codex', extensionId: 'openai.chatgpt', connection: 'mcp' },
  { id: 'cline', label: 'Cline', extensionId: 'saoudrizwan.claude-dev', connection: 'files' },
  { id: 'roo-code', label: 'Roo Code', extensionId: 'RooVeterinaryInc.roo-cline', connection: 'files' },
  { id: 'kilo-code', label: 'Kilo Code', extensionId: 'kilocode.kilo-code', connection: 'files' },
  { id: 'continue', label: 'Continue', extensionId: 'Continue.continue', connection: 'files' },
  { id: 'gemini', label: 'Gemini Code Assist', extensionId: 'Google.geminicodeassist', connection: 'files' },
]

export const harnessWith = (id: string): Harness | undefined => HARNESSES.find((harness) => harness.id === id)
export const labelOf = (id: string): string => harnessWith(id)?.label ?? id
