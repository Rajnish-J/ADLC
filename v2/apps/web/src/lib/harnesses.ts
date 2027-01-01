/** The coding agents that ADLC knows by name. A project can allow others by their id. */
export const KNOWN_HARNESSES: Record<string, string> = {
  'claude-code': 'Claude Code',
  copilot: 'GitHub Copilot',
  codex: 'Codex',
  adlc: 'ADLC',
}
export const harnessName = (id: string) => KNOWN_HARNESSES[id] ?? id
