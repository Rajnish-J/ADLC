// What the coding agent may not run, also when somebody would say yes: whatever takes work away for good or sends it to
// others. This reads the text of a command. It helps against mistakes and is not a wall: a program can do anything
// without saying so. The wall is the yes of the person to exactly this command.
import { commandsIn, programOf, SHELLS } from '@adlc/contracts'

/** Commands of git that are known here. An unknown one can be a short name for another one that somebody set up. */
const KNOWN = new Set(
  (
    'add am apply archive bisect blame branch bundle cat-file check-attr check-ignore check-ref-format checkout cherry ' +
    'cherry-pick clone commit config count-objects describe diff diff-files diff-index diff-tree fetch for-each-ref ' +
    'format-patch fsck grep hash-object help init lfs log ls-files ls-remote ls-tree merge merge-base merge-tree mv ' +
    'name-rev notes pull range-diff rebase remote restore rev-list rev-parse revert rm shortlog show show-branch ' +
    'show-ref sparse-checkout stash status submodule switch symbolic-ref tag var verify-commit verify-tag version ' +
    'whatchanged worktree write-tree'
  ).split(' '),
)
/** Never, in whatever form. */
const NEVER: Record<string, string> = {
  push: 'sends commits to others',
  'send-pack': 'sends commits to others',
  reset: 'can take away changes that are not committed',
  clean: 'deletes files that git does not know',
  'update-ref': 'can take away a branch',
  reflog: 'can take away the only way back',
  gc: 'can take away the only way back',
  prune: 'can take away the only way back',
  'filter-branch': 'rewrites the history',
  'filter-repo': 'rewrites the history',
}
/** Options of git itself that have their value in the next word. */
const WITH_VALUE = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--config-env'])

/** Git also takes the beginning of a long option, such as --forc. */
const isLong = (word: string, name: string) => {
  if (!word.startsWith('--')) return false
  const given = word.slice(2).split('=')[0]!
  return given.length > 1 && (name.startsWith(given) || given.startsWith(`${name}-`))
}
/** Whether short options, also several in one word, have one of these letters. */
const hasShort = (word: string, letters: string) =>
  /^-[A-Za-z]+/.test(word) && [...word.slice(1)].some((letter) => letters.includes(letter))

const has = (words: readonly string[], long: string | null, short = '') => {
  // After this, git reads names of files and no options.
  const end = words.indexOf('--')
  const options = end < 0 ? words : words.slice(0, end)
  return options.some((word) => (long !== null && isLong(word, long)) || hasShort(word, short))
}

/** With -f for force. In others, such as grep, it is something else. */
const FORCE_IS_F = new Set([
  'add',
  'branch',
  'checkout',
  'fetch',
  'mv',
  'pull',
  'rm',
  'submodule',
  'switch',
  'tag',
  'worktree',
])

/**
 * Why this call of git may not run.
 * @param words What comes after `git`.
 * @param isSure Whether git is the program here, and not a word for another one, as in `echo git is good`.
 */
function againstGit(words: readonly string[], isSure: boolean): string | null {
  let at = 0
  while (at < words.length && words[at]!.startsWith('-')) {
    const word = words[at]!
    const value = WITH_VALUE.has(word) ? (words[at + 1] ?? '') : word
    if (/^(-c|--config-env=)?\s*(alias|core\.(hookspath|sshcommand|fsmonitor))\b/i.test(value)) {
      return 'it changes what the commands of git do'
    }
    at += WITH_VALUE.has(word) ? 2 : 1
  }
  const [name, ...rest] = words.slice(at)
  // Such as `git --version`.
  if (name === undefined) return null
  const never = Object.hasOwn(NEVER, name) ? NEVER[name] : undefined
  if (never) return `git ${name} ${never}`
  if (!KNOWN.has(name) && !isSure) return null
  if (!KNOWN.has(name))
    return `git ${name.slice(0, 40)} is no command that is known here, so nobody can say what it does`
  if (has(rest, 'force', FORCE_IS_F.has(name) ? 'f' : '')) return 'force takes away what others or you did'
  if (name === 'branch' && has(rest, 'delete', 'dDMC')) return 'it takes away a branch'
  if (name === 'tag' && has(rest, 'delete', 'd')) return 'it takes away a tag'
  if (name === 'checkout' && has(rest, null, 'B')) return 'it takes away a branch'
  if (name === 'switch' && has(rest, 'discard-changes', 'C')) return 'it takes away changes or a branch'
  if (name === 'symbolic-ref' && has(rest, 'delete', 'd')) return 'it takes away a branch'
  const [second] = rest.filter((word) => !word.startsWith('-'))
  if (name === 'stash' && (second === 'drop' || second === 'clear'))
    return `git stash ${second} takes away saved changes`
  if (name === 'lfs' && second === 'push') return 'git lfs push sends files to others'
  if (name === 'config' && rest.some((word) => /^(alias\.|core\.(hookspath|sshcommand|fsmonitor)$)/i.test(word))) {
    return 'it changes what the commands of git do'
  }
  return null
}

const DEPTH_MAX = 4

function against(line: string, depth: number): string | null {
  for (const words of commandsIn(line)) {
    for (const [at, word] of words.entries()) {
      // Also behind other programs, such as `timeout 10 git push` or `cmd /c git push`.
      const reason = programOf(word) === 'git' ? againstGit(words.slice(at + 1), at === 0) : null
      if (reason) return reason
    }
    const isShell = words.some((word) => SHELLS.has(programOf(word)))
    const isPowerShell = words.some((word) => /^(powershell|pwsh)$/.test(programOf(word)))
    if (isPowerShell && words.some((word) => /^[-/](ec?|en(c.*)?)$/i.test(word))) {
      return 'its command is encoded, so nobody can read it'
    }
    // A shell runs its text, and some commands of git run what they are given for each step.
    const runsText = isShell || words.some((word) => ['submodule', 'rebase', 'bisect'].includes(word))
    if (!runsText || depth >= DEPTH_MAX) continue
    for (const word of words) {
      const reason = /\s/.test(word) ? against(word, depth + 1) : null
      if (reason) return reason
    }
  }
  return null
}

/** Why this command is refused. Null when nothing is against it. */
export function refusalOf(command: string): string | null {
  // The signs that a shell takes away before it looks for the program.
  const readings = [command, command.replaceAll('^', ''), command.replace(/\\(?=[A-Za-z-])/g, '')]
  for (const reading of new Set(readings)) {
    const reason = against(reading, 0)
    if (reason) return reason
  }
  return null
}
