// The tools of the coding agent for git. Reading needs no yes. Staging, committing, new branches and the stash do. There
// is no tool that takes work away or sends it to others.
import { BranchNameSchema } from '@adlc/contracts'
import { z } from 'zod'
import { AgentGit, exactly } from '../git.js'
import { isOpenPath, type Place } from '../paths.js'
import { runLaunch, shown, type Shell } from '../shell.js'
import { defineTool, ToolError, type AgentTool, type PreparedCall } from '../tool.js'

/** Hooks of a project can run its tests. */
const COMMIT_MS = 600_000
const LOG_DEFAULT = 20
const LOG_MAX = 200
const LISTED_MAX = 200
const DIFF = ['--relative', '--no-ext-diff', '--no-textconv', '--no-renames']

const where = z.string().min(1).max(1_000).optional().describe('Only this file or folder.')
const commit = z.string().trim().min(1).max(250).describe('A hash, a branch or a tag, such as HEAD~2.')
const isIn = ({ path }: Place) => (path ? ` in ${path}` : '')
const listed = (paths: readonly string[]) =>
  paths.slice(0, LISTED_MAX).join('\n') + (paths.length > LISTED_MAX ? `\nand ${paths.length - LISTED_MAX} more` : '')
const leftOut = (closed: readonly string[]) =>
  closed.length > 0 ? `\n\n(Left out, because they usually hold secrets: ${closed.slice(0, 20).join(', ')})` : ''

/** A rule can forbid a command of git, and it counts for the tools as well. */
function assertAllowed({ forbids }: Shell, command: string): void {
  const reason = forbids?.(command)
  if (reason) throw new ToolError(reason)
}

/** What a diff says, with a list of the files when there is nothing else to say about them. */
async function diffText(
  shell: Shell,
  git: AgentGit,
  diff: readonly string[],
  place: Place,
  statOnly: boolean,
  signal: AbortSignal,
) {
  const { closed, paths } = await git.openPaths(diff, place, signal)
  const kind = statOnly ? ['--stat=200'] : ['--stat=200', '--patch']
  const text = await git.must([...diff, ...kind, '--', ...paths], { signal })
  return (text.trim() ? await shown(shell, text) : '') + leftOut(closed)
}

const gitStatus = (shell: Shell) =>
  defineTool({
    name: 'git_status',
    description: 'Shows the branch and the files that are staged, changed or new.',
    input: z.strictObject({ path: where }),
    changes: false,
    async prepare({ path = '.' }) {
      const place = await shell.folder.locate(path)
      return {
        label: `Git status${isIn(place)}`,
        async run(signal) {
          const git = await AgentGit.open(shell)
          const text = await git.must(['status', '--short', '--branch', '--', exactly(place.path)], { signal })
          const lines = text.trimEnd().split('\n')
          return (await shown(shell, text)) + (lines.length === 1 ? '\nNothing is changed.' : '')
        },
      }
    },
  })

const gitDiff = (shell: Shell) =>
  defineTool({
    name: 'git_diff',
    description:
      'Shows changes: without anything else, those that are not staged. With staged, those that the next commit gets. With from, everything since a commit, and with to, between two commits. New files are not in it until they are staged.',
    input: z.strictObject({
      staged: z.boolean().optional(),
      from: commit.optional(),
      to: commit.optional(),
      path: where,
      only_names: z.boolean().optional().describe('Only the files and how much changed in each.'),
    }),
    changes: false,
    async prepare({ staged = false, from, to, path = '.', only_names = false }) {
      if (to && !from) throw new ToolError('Give from as well, or only from.')
      if (staged && to) throw new ToolError('Staged changes are compared with one commit, so leave out to.')
      const place = await shell.folder.locate(path)
      const range = [from, to].filter(Boolean).join(' to ')
      return {
        label: `Git diff${staged ? ' of what is staged' : ''}${range ? ` since ${range}` : ''}${isIn(place)}`,
        async run(signal) {
          const git = await AgentGit.open(shell)
          const commits = await Promise.all([from, to].flatMap((name) => (name ? [git.commit(name)] : [])))
          const diff = ['diff', ...DIFF, ...(staged ? ['--cached'] : []), ...commits]
          return (await diffText(shell, git, diff, place, only_names, signal)) || 'There are no such changes.'
        },
      }
    },
  })

const gitLog = (shell: Shell) =>
  defineTool({
    name: 'git_log',
    description: 'Lists commits, the newest first: hash, date, author and the first line of the message.',
    input: z.strictObject({
      from: commit.optional().describe('Where to start. The current commit when left out.'),
      path: where,
      limit: z.int().min(1).max(LOG_MAX).optional().describe(`${LOG_DEFAULT} when left out.`),
    }),
    changes: false,
    async prepare({ from = 'HEAD', path = '.', limit = LOG_DEFAULT }) {
      const place = await shell.folder.locate(path)
      return {
        label: `Git log${isIn(place)}`,
        async run(signal) {
          const git = await AgentGit.open(shell)
          const start = await git.commit(from)
          const format = ['--no-show-signature', '--date=short', '--format=%h %ad %an: %s', `--max-count=${limit}`]
          const only = place.path ? [exactly(place.path)] : []
          const text = await git.must(['log', ...format, start, '--', ...only], { signal })
          return (await shown(shell, text)) || 'There are no commits for it.'
        },
      }
    },
  })

const gitShow = (shell: Shell) =>
  defineTool({
    name: 'git_show',
    description:
      'Shows one commit: its message and its changes. With a file and as_it_was, it shows the whole file as it was in that commit.',
    input: z.strictObject({
      commit: commit.optional().describe('The current commit when left out.'),
      path: where,
      as_it_was: z.boolean().optional().describe('The content of the file in path, and no changes.'),
    }),
    changes: false,
    async prepare({ commit: name = 'HEAD', path = '.', as_it_was = false }) {
      const place = await shell.folder.locate(path)
      if (as_it_was && !place.path) throw new ToolError('Name the file in path.')
      return {
        label: as_it_was ? `Show ${place.path} as it was in ${name}` : `Show commit ${name}${isIn(place)}`,
        async run(signal) {
          const git = await AgentGit.open(shell)
          const sha = await git.commit(name)
          if (as_it_was) {
            const { code, text } = await git.ask(['cat-file', 'blob', `${sha}:./${place.path}`], { signal })
            if (code !== 0) throw new ToolError(`${place.path} was no file in ${name}.`)
            return (await shown(shell, text)) || '(The file was empty.)'
          }
          const about = await git.must(
            [
              'show',
              '--no-patch',
              '--no-show-signature',
              '--date=iso',
              '--format=commit %H%nAuthor: %an%nDate: %ad%n%n%B',
              sha,
            ],
            { signal },
          )
          // The first parent, and everything for a commit without one.
          const diff = ['diff-tree', '-r', '--root', '--no-commit-id', '-m', '--first-parent', ...DIFF, sha]
          return `${await shown(shell, about)}\n\n${(await diffText(shell, git, diff, place, false, signal)) || 'It changes nothing here.'}`
        },
      }
    },
  })

const gitBlame = (shell: Shell) =>
  defineTool({
    name: 'git_blame',
    description: 'Says for each line of a file which commit changed it last, when and by whom.',
    input: z.strictObject({
      path: z.string().min(1).max(1_000),
      start_line: z.int().min(1).optional(),
      end_line: z.int().min(1).optional(),
    }),
    changes: false,
    async prepare({ path, start_line, end_line }) {
      if (start_line && end_line && start_line > end_line) throw new ToolError('start_line comes after end_line.')
      const place = await shell.folder.locate(path)
      return {
        label: `Git blame of ${place.path}`,
        async run(signal) {
          const git = await AgentGit.open(shell)
          const lines = start_line || end_line ? ['-L', `${start_line ?? 1},${end_line ?? ''}`] : []
          const args = ['blame', '--date=short', '--no-textconv', ...lines, '--', place.path]
          const { code, text, error } = await git.ask(args, { signal })
          if (code !== 0)
            throw new ToolError(`Git knows nothing about these lines: ${await shown(shell, error, 300, 300)}`)
          return shown(shell, text)
        },
      }
    },
  })

// Changes.

const gitAdd = (shell: Shell) =>
  defineTool({
    name: 'git_add',
    description: 'Stages files for the next commit, as they are now. Name files or folders. Deleted files count too.',
    input: z.strictObject({ paths: z.array(z.string().min(1).max(1_000)).min(1).max(200) }),
    changes: true,
    async prepare({ paths }, signal) {
      assertAllowed(shell, 'git add')
      const git = await AgentGit.open(shell)
      const places = await Promise.all(paths.map((path) => shell.folder.locateForChange(path)))
      const wanted = places.map(({ path }) => exactly(path))
      const list = ['ls-files', '-z', '--modified', '--deleted', '--others', '--exclude-standard', '--', ...wanted]
      const files = [...new Set((await git.must(list, { signal })).split('\0').filter(Boolean))].sort()
      const closed = files.filter((path) => !isOpenPath(path))
      if (closed.length > 0) {
        throw new ToolError(
          `These usually hold secrets, so they are not staged: ${closed.slice(0, 20).join(', ')}. Name the other files.`,
        )
      }
      if (files.length === 0) throw new ToolError('There is nothing to stage there. What git ignores does not count.')
      return {
        label: `Stage ${files.length === 1 ? files[0]! : `${files.length} files`}`,
        question: {
          kind: 'other',
          title: `Stage ${files.length === 1 ? 'this file' : `these ${files.length} files`}?`,
          detail: listed(files),
        },
        async run(signal) {
          const names = ['--pathspec-from-file=-', '--pathspec-file-nul']
          await git.must(['add', '--all', ...names], { signal, input: files.map(exactly).join('\0') })
          return `Staged:\n${listed(files)}`
        },
      }
    },
  })

const gitCommit = (shell: Shell) =>
  defineTool({
    name: 'git_commit',
    description:
      'Makes a commit of what is staged, in the name of the person. Stage the files with git_add first, and look at them with git_diff. The hooks of the project run.',
    input: z.strictObject({
      message: z.string().trim().min(1).max(5_000).describe('In the style of the other messages: see git_log.'),
    }),
    changes: true,
    async prepare({ message }, signal) {
      assertAllowed(shell, 'git commit')
      if (/[^\P{C}\n\t]/u.test(message)) throw new ToolError('The message has signs in it that nobody can see.')
      const git = await AgentGit.open(shell)
      const staged = ['diff', '--cached', '--no-ext-diff', '--no-renames', '-z', '--name-status']
      const parts = (await git.must(staged, { signal })).split('\0').filter(Boolean)
      const files = parts.flatMap((status, at) => (at % 2 === 0 ? [{ status, path: parts[at + 1]! }] : []))
      if (files.length === 0)
        throw new ToolError('Nothing is staged, so there is nothing to commit. Use git_add first.')
      const closed = files.filter(({ status, path }) => status !== 'D' && !isOpenPath(path))
      if (closed.length > 0) {
        throw new ToolError(
          `These are staged and usually hold secrets: ${closed.map(({ path }) => path).join(', ')}. Tell the person.`,
        )
      }
      const { code, text: ident } = await git.ask(['var', 'GIT_AUTHOR_IDENT'], { signal })
      const author = /^(.*?) <([^>]*)>/.exec(ident)
      if (code !== 0 || !author) {
        throw new ToolError('Git does not know the name of the person. Ask them to set user.name and user.email first.')
      }
      const tree = await git.must(['write-tree'], { signal })
      const list = files.map(({ status, path }) => `${status} ${path}`)
      return {
        label: `Commit ${files.length} files: ${message.split('\n')[0]!}`,
        question: {
          kind: 'other',
          title: `Commit as ${author[1]} <${author[2]}>?`,
          detail: `${message}\n\n${listed(list)}`,
        },
        async run(signal) {
          if ((await git.must(['write-tree'], { signal })) !== tree) {
            throw new ToolError(
              'What is staged changed after the person was asked. Nothing was committed. Look at it and try again.',
            )
          }
          const { launch, env } = git.launch(['commit', '--cleanup=whitespace', '-m', message])
          const cwd = shell.folder.root
          const { exitCode, output } = await runLaunch(shell, launch, { cwd, env, timeoutMs: COMMIT_MS }, signal)
          if (exitCode !== 0)
            throw new ToolError(`The commit was not made. A hook of the project can be the reason.\n\n${output}`)
          return output
        },
      }
    },
  })

const gitBranch = (shell: Shell) =>
  defineTool({
    name: 'git_branch',
    description:
      'Lists the branches, or makes a new one from the current commit and goes to it. It deletes no branch and goes to no other one.',
    input: z.strictObject({
      create: BranchNameSchema.optional().describe('The name of the new branch. Without it, the branches are listed.'),
      from: commit.optional().describe('Where the new branch starts. The files must fit, so usually leave it out.'),
    }),
    changes: true,
    async prepare({ create, from }): Promise<PreparedCall> {
      const git = await AgentGit.open(shell)
      if (!create) {
        return {
          label: 'List the branches',
          isReading: true,
          run: async (signal) => {
            const format = '--format=%(HEAD) %(refname:short) %(objectname:short) %(committerdate:short) %(subject)'
            const text = await git.must(['branch', '--list', '--sort=-committerdate', format], { signal })
            return (await shown(shell, text)) || 'There is no branch with a commit yet.'
          },
        }
      }
      assertAllowed(shell, `git switch -c ${create}`)
      const start = from ? [await git.commit(from)] : []
      if ((await git.ask(['rev-parse', '--verify', '--quiet', `refs/heads/${create}`])).code === 0) {
        throw new ToolError(`There is a branch ${create} already.`)
      }
      return {
        label: `Make the branch ${create}`,
        question: {
          kind: 'other',
          title: `Make the branch ${create} and go to it?`,
          detail: `It starts at ${from ?? 'the current commit'}. Changes that are not committed come along.`,
        },
        async run(signal) {
          await git.must(['switch', '--create', create, ...start], { signal })
          return `You are on the new branch ${create} now.`
        },
      }
    },
  })

const gitStash = (shell: Shell) =>
  defineTool({
    name: 'git_stash',
    description:
      'Puts changes that are not committed aside (push), lists what was put aside (list), shows one (show) or brings one back (apply). An entry stays in the list, because nothing is deleted here.',
    input: z.strictObject({
      action: z.enum(['list', 'show', 'push', 'apply']),
      message: z
        .string()
        .trim()
        .min(1)
        .max(200)
        .regex(/^\P{C}+$/u)
        .optional()
        .describe('For push: what it is.'),
      include_new: z.boolean().optional().describe('For push: also files that git does not know yet.'),
      entry: z.int().min(0).max(10_000).optional().describe('For show and apply: its number. 0 is the last one.'),
    }),
    changes: true,
    async prepare({ action, message, include_new = false, entry = 0 }, signal): Promise<PreparedCall> {
      const git = await AgentGit.open(shell)
      const name = `stash@{${entry}}`
      if (action === 'list') {
        return {
          label: 'List the stash',
          isReading: true,
          run: async (stop) =>
            (await shown(shell, await git.must(['stash', 'list', '--date=short'], { signal: stop }))) ||
            'The stash is empty.',
        }
      }
      if (action === 'push') {
        assertAllowed(shell, 'git stash push')
        const files = (
          await git.must(['status', '--short', ...(include_new ? [] : ['--untracked-files=no'])], { signal })
        ).trimEnd()
        if (!files) throw new ToolError('There are no changes to put aside.')
        return {
          label: 'Put the changes aside',
          question: {
            kind: 'other',
            title: 'Put these changes aside in the stash?',
            detail: listed(files.split('\n')),
          },
          async run(stop) {
            const options = [...(include_new ? ['--include-untracked'] : []), ...(message ? ['-m', message] : [])]
            return shown(shell, await git.must(['stash', 'push', ...options], { signal: stop }))
          },
        }
      }
      const sha = await git.commit(name)
      const root = await shell.folder.locate('.')
      const diff = ['diff', ...DIFF, `${sha}^1`, sha]
      if (action === 'show') {
        return {
          label: `Show ${name}`,
          isReading: true,
          run: async (stop) =>
            (await diffText(shell, git, diff, root, false, stop)) || 'It has no changes of known files here.',
        }
      }
      assertAllowed(shell, 'git stash apply')
      const { files } = await git.openPaths(diff, root, signal)
      return {
        label: `Bring back ${name}`,
        question: {
          kind: 'other',
          title: `Bring back the changes of ${name}?`,
          detail: listed(files) || 'Only new files.',
        },
        async run(stop) {
          return shown(shell, await git.must(['stash', 'apply', sha], { signal: stop }))
        },
      }
    },
  })

export const gitTools = (shell: Shell): AgentTool[] => [
  gitStatus(shell),
  gitDiff(shell),
  gitLog(shell),
  gitShow(shell),
  gitBlame(shell),
  gitAdd(shell),
  gitCommit(shell),
  gitBranch(shell),
  gitStash(shell),
]
