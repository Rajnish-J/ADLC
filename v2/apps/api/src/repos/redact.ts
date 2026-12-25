// Keeps GitHub credentials out of logs and stored error messages (ADR 0009). Matching is by shape, so it also covers
// tokens the platform does not know about. GitHub's token format changes, so only the prefix is relied on.
const PATTERNS: [RegExp, string][] = [
  [/(?:gh[opusr]_|github_pat_)[\w.-]+/g, '***'],
  [/(authorization:\s*(?:basic|bearer|token)\s+)[^\s"'\\]+/gi, '$1***'],
  // Credentials inside an address.
  [/(https?:\/\/)[^@/\s"'\\]+@/gi, '$1'],
]

export function redactSecrets(text: string): string {
  return PATTERNS.reduce((out, [pattern, replacement]) => out.replace(pattern, replacement), text)
}
