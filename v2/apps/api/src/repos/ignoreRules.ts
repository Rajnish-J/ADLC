// Which files of a branch the platform keeps. A repository can track files its .gitignore excludes (committed before
// the rule, or force-added). Those are dropped, with git's own semantics: a .gitignore applies below its folder, deeper
// files win, and nothing inside an ignored folder comes back. .git and node_modules are never kept, and files that look
// like secrets are listed but their content is never stored.
import ignore, { type Ignore } from 'ignore'

export type Classification = 'keep' | 'ignored' | 'secret'

const NEVER_KEPT = new Set(['.git', 'node_modules'])

const SECRET_NAMES = [
  /^\.env$/i,
  /^\.env\.(?!(example|sample|template|defaults?|dist)$).+$/i,
  /\.(pem|key|pfx|p12|jks|keystore|publishsettings|ppk)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)$/i,
  /^secrets?\.(json|ya?ml|toml|ini|env|txt)$/i,
  /^\.(netrc|pgpass|npmrc|pypirc)$/i,
  /^credentials(\.json)?$/i,
]

export function looksSecret(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1)
  return SECRET_NAMES.some((pattern) => pattern.test(name))
}

/** The folder a .gitignore at `path` governs ('' for the root), or null when the path is not a .gitignore. */
export function gitignoreDir(path: string): string | null {
  if (path === '.gitignore') return ''
  return path.endsWith('/.gitignore') ? path.slice(0, -'/.gitignore'.length) : null
}

const depth = (dir: string) => (dir === '' ? 0 : dir.split('/').length)

export class IgnoreRules {
  /** Shallow to deep, so that deeper files are applied last and win. */
  private readonly levels: { prefix: string; rules: Ignore }[]

  /** @param gitignores folder ('' for the root) to the text of its .gitignore. */
  constructor(gitignores: ReadonlyMap<string, string>) {
    this.levels = [...gitignores]
      .sort(([a], [b]) => depth(a) - depth(b))
      .map(([dir, text]) => ({
        prefix: dir === '' ? '' : `${dir}/`,
        rules: ignore({ allowRelativePaths: true }).add(text),
      }))
  }

  /** Whether the rules exclude the path itself. A folder ends with a slash. */
  private matches(path: string): boolean {
    let ignored = false
    for (const { prefix, rules } of this.levels) {
      if (!path.startsWith(prefix) || path === prefix) continue
      const result = rules.test(path.slice(prefix.length))
      if (result.ignored) ignored = true
      else if (result.unignored) ignored = false
    }
    return ignored
  }

  classify(path: string): Classification {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      if (NEVER_KEPT.has(parts[i - 1]!) || this.matches(`${parts.slice(0, i).join('/')}/`)) return 'ignored'
    }
    if (this.matches(path)) return 'ignored'
    return looksSecret(path) ? 'secret' : 'keep'
  }
}
