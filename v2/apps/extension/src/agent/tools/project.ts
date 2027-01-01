// The tools of the coding agent that say what a project is made of: an overview, its dependencies and the size of files.
// They report what is written in the files and run nothing.
import { redactSecrets } from '@adlc/core'
import { extname } from 'node:path/posix'
import { z } from 'zod'
import { FILE_MAX_BYTES, kindOf, readText } from '../changes.js'
import { caveatOf, hasSymbols, type CodeReader } from '../code.js'
import { shortened } from '../codeText.js'
import { isManifest, isOtherManifest, readManifest, type Manifest } from '../manifests.js'
import { defineTool, ToolError, type AgentTool } from '../tool.js'
import { filesIn, matcher } from './search.js'

const MANIFESTS_MAX = 20
const SCRIPTS_MAX = 60
const LIST_MAX = 15
const DEPENDENCIES_MAX = 500

const where = z.string().min(1).max(1_000).optional().describe('A folder. The open folder when left out.')
const placeOf = (given: string) => (given ? ` in ${given}` : '')
const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? '' : 's'}`
const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)
const depthOf = (path: string) => path.split('/').length
/** What is closest to the top first. */
const byDepth = (a: string, b: string) => depthOf(a) - depthOf(b) || (a < b ? -1 : 1)
const limited = (paths: readonly string[], most = LIST_MAX) => {
  const shown = [...paths].sort(byDepth).slice(0, most)
  return shown.join(', ') + (paths.length > shown.length ? ` and ${paths.length - shown.length} more` : '')
}

function tally(keys: readonly string[]): [string, number][] {
  const counts = new Map<string, number>()
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1)
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))
}

/** The manifests in a place, each with what it says or why it cannot be read. */
async function manifestsIn(reader: CodeReader, files: readonly string[]) {
  const paths = files.filter(isManifest).sort(byDepth)
  const read = await Promise.all(
    paths.slice(0, MANIFESTS_MAX).map(async (path): Promise<{ path: string; found: Manifest | string }> => {
      try {
        const { text } = await readText(reader.disk, await reader.folder.locate(path))
        return { path, found: readManifest(path, text) }
      } catch (error) {
        return { path, found: (error as Error).message }
      }
    }),
  )
  return { read, left: paths.length - read.length, others: files.filter(isOtherManifest) }
}

/** Files that say how the project is checked, built and worked on. */
const TELLING: [string, RegExp][] = [
  ['Notes for people', /(^|\/)(README|CONTRIBUTING|ARCHITECTURE)[^/]*$/i],
  [
    'Notes for agents',
    /(^|\/)(AGENTS\.md|CLAUDE\.md|copilot-instructions\.md|\.cursorrules)$|(^|\/)\.cursor\/rules\//i,
  ],
  ['What it needs to run', /^\.adlc\/environment\.yaml$/],
  ['CI', /^\.github\/workflows\/[^/]+\.ya?ml$|^(\.gitlab-ci\.yml|Jenkinsfile)$|^\.circleci\/config\.yml$/],
  [
    'Tests',
    /(^|\/)((vitest|jest|playwright|cypress|karma)[\w.-]*\.(config\.)?([cm]?[jt]s|json)|pytest\.ini|tox\.ini|conftest\.py|noxfile\.py)$/,
  ],
  [
    'Types and linters',
    /(^|\/)(tsconfig[\w.-]*\.json|eslint\.config\.[cm]?[jt]s|\.eslintrc[\w.]*|\.prettierrc[\w.]*|biome\.jsonc?|ruff\.toml|mypy\.ini|\.flake8|\.golangci\.ya?ml)$/,
  ],
  [
    'Build and containers',
    /(^|\/)(Makefile|justfile|Taskfile\.ya?ml|Dockerfile[^/]*|(docker-)?compose[\w.-]*\.ya?ml)$/,
  ],
]

const projectOverview = (reader: CodeReader) =>
  defineTool({
    name: 'project_overview',
    description:
      'Says what a project is made of: folders, languages, packages with their scripts, and the files for tests, linters, CI and notes. Use it first in a project that you do not know.',
    input: z.strictObject({ path: where }),
    changes: false,
    async prepare({ path = '.' }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Overview${placeOf(place.path)}`,
        async run(signal) {
          const { files } = await filesIn(reader, path, signal)
          if (files.length === 0) return 'There are no files here.'
          const inside = files.map((file) => (place.path ? file.slice(place.path.length + 1) : file))
          const folders = tally(inside.flatMap((file) => (file.includes('/') ? [`${file.split('/')[0]}/`] : [])))
          const endings = tally(files.map((file) => extname(file) || nameOf(file)))
          const some = (list: [string, number][]) =>
            list
              .slice(0, LIST_MAX)
              .map(([name, count]) => `${name} ${count}`)
              .join(', ')
          const { read, left, others } = await manifestsIn(reader, files)
          const parts = [
            `${counted(files.length, 'file')}${placeOf(place.path)}. What git ignores is left out.`,
            ...(folders.length > 0 ? [`Folders: ${some(folders)}`] : []),
            `Files by ending: ${some(endings)}`,
            '',
          ]
          if (read.length === 0) parts.push('No file of a package manager was found that can be read here.')
          for (const { path, found } of read) {
            if (typeof found === 'string') {
              parts.push(`${path} cannot be read: ${shortened(found)}`)
              continue
            }
            const { name, version, needs, scripts } = found
            const about = [name, version, ...needs.map((need) => `needs ${need}`)].filter(Boolean).join(', ')
            parts.push(`${path}${about ? `: ${about}` : ''}`)
            for (const { name, command } of scripts.slice(0, SCRIPTS_MAX)) {
              // A script can have a password in it.
              parts.push(`  ${name}: ${shortened(redactSecrets(command), 300)}`)
            }
            if (scripts.length > SCRIPTS_MAX)
              parts.push(`  and ${counted(scripts.length - SCRIPTS_MAX, 'more script')}`)
          }
          if (left > 0) parts.push(`${left} more are not shown. Name a folder to see them.`)
          if (others.length > 0) parts.push(`Not read here: ${limited(others)}`)
          parts.push('')
          for (const [title, pattern] of TELLING) {
            const found = files.filter((file) => pattern.test(file))
            if (found.length > 0) parts.push(`${title}: ${limited(found)}`)
          }
          return parts.join('\n').trimEnd()
        },
      }
    },
  })

const listDependencies = (reader: CodeReader) =>
  defineTool({
    name: 'list_dependencies',
    description:
      'Lists the packages that a project asks for, with the versions as written in package.json, pyproject.toml, requirements*.txt, Cargo.toml and go.mod. Not what is installed.',
    input: z.strictObject({
      path: where,
      include_dev: z.boolean().optional().describe('Also what is only needed for development. Yes when left out.'),
    }),
    changes: false,
    async prepare({ path = '.', include_dev = true }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Dependencies${placeOf(place.path)}`,
        async run(signal) {
          const { files } = await filesIn(reader, path, signal)
          const { read, left, others } = await manifestsIn(reader, files)
          const notRead = others.length > 0 ? [`Not read here: ${limited(others)}`] : []
          if (read.length === 0) {
            return [
              `No file with dependencies was found${placeOf(place.path)} that can be read here.`,
              ...notRead,
            ].join('\n')
          }
          const broken = read.filter(({ found }) => typeof found === 'string')
          if (broken.length === read.length) {
            throw new ToolError(broken.map(({ path, found }) => `${path} cannot be read: ${String(found)}`).join('\n'))
          }
          let room = DEPENDENCIES_MAX
          const parts = read.flatMap(({ path, found }) => {
            if (typeof found === 'string') return [`${path} cannot be read: ${shortened(found)}`, '']
            const wanted = found.dependencies.filter(({ isDev }) => include_dev || !isDev)
            const shown = wanted.slice(0, Math.max(0, room))
            room -= shown.length
            return [
              `${path}:${wanted.length === 0 ? ' none' : ''}`,
              // An address of a package can hold a token.
              ...shown.map(
                ({ name, version, isDev }) => `  ${redactSecrets(`${name} ${version}`).trim()}${isDev ? ' (dev)' : ''}`,
              ),
              ...(shown.length < wanted.length ? [`  and ${wanted.length - shown.length} more`] : []),
              ...found.notes.map((note) => `  (${note})`),
              '',
            ]
          })
          return [
            ...parts,
            ...(left > 0 ? [`${counted(left, 'more file')} not shown. Name a folder to see them.`] : []),
            ...notRead,
            '(Versions as written, not as installed. The lock file has those.)',
          ].join('\n')
        },
      }
    },
  })

const COMMENT: [RegExp, RegExp][] = [
  [/\.(py|pyi|rb|sh|bash|zsh|ya?ml|toml|r|pl|ps1|tf|dockerfile)$/i, /^\s*#/],
  [/\.(sql|lua|hs)$/i, /^\s*--/],
  [/\.([cm]?[jt]sx?|java|go|rs|c|h|cc|cpp|hpp|cs|kt|swift|scala|php|dart)$/i, /^\s*(\/\/|\/\*|\*)/],
]

const fileStats = (reader: CodeReader) =>
  defineTool({
    name: 'file_stats',
    description:
      'Counts bytes, lines and declarations of a file. For a folder, it counts files and lines by ending and names the largest files. Use it to decide whether to read a file whole or in parts.',
    input: z.strictObject({
      path: z.string().min(1).max(1_000).optional().describe('A file or a folder. The open folder when left out.'),
      pattern: z.string().min(1).max(500).optional().describe('Only files that match, such as **/*.py.'),
    }),
    changes: false,
    async prepare({ path = '.', pattern }) {
      const place = await reader.folder.locate(path)
      return {
        label: `Size of ${place.path || 'the folder'}`,
        async run(signal) {
          const found = await kindOf(place)
          if (found?.kind === 'file') {
            if (found.size > FILE_MAX_BYTES) {
              return `${place.path}: ${found.size} bytes. That is over the limit of ${FILE_MAX_BYTES}, so read_file refuses it. search_files leaves it out too.`
            }
            const { file, lines } = await reader.open(place)
            const comment = COMMENT.find(([ending]) => ending.test(place.path))?.[1]
            const caveat = hasSymbols(place.path) ? caveatOf(file) : null
            return [
              `${place.path}: ${found.size} bytes`,
              `lines: ${found.size === 0 ? 0 : lines.length}, not empty: ${lines.filter((line) => line.trim() !== '').length}`,
              ...(comment ? [`lines that are a comment: ${lines.filter((line) => comment.test(line)).length}`] : []),
              ...(hasSymbols(place.path) ? [`declarations: ${file.symbols.length}`] : []),
              ...(caveat ? [`(${caveat})`] : []),
            ].join('\n')
          }
          const { files } = await filesIn(reader, path, signal)
          const isWanted = pattern ? matcher(pattern) : () => true
          const wanted = files.filter((file) => isWanted(place.path ? file.slice(place.path.length + 1) : file))
          const { sizes, lines } = await reader.measure(wanted, signal)
          if (sizes.size === 0) return 'Nothing was found.'
          const groups = new Map<string, { files: number; bytes: number; lines: number }>()
          for (const [file, size] of sizes) {
            const ending = extname(file) || nameOf(file)
            const group = groups.get(ending) ?? { files: 0, bytes: 0, lines: 0 }
            groups.set(ending, group)
            group.files++
            group.bytes += size
            group.lines += lines.get(file) ?? 0
          }
          const total = [...groups.values()].reduce((sum, group) => sum + group.lines, 0)
          const rows = [...groups].sort((a, b) => b[1].lines - a[1].lines || b[1].bytes - a[1].bytes)
          const largest = [...sizes].sort((a, b) => b[1] - a[1]).slice(0, LIST_MAX)
          const over = [...sizes].filter(([, size]) => size > FILE_MAX_BYTES)
          return [
            `${counted(sizes.size, 'file')}, ${counted(total, 'line')} of text`,
            ...rows
              .slice(0, 2 * LIST_MAX)
              .map(
                ([ending, group]) =>
                  `${ending}: ${counted(group.files, 'file')}, ${counted(group.lines, 'line')}, ${group.bytes} bytes`,
              ),
            ...(rows.length > 2 * LIST_MAX ? [`and ${rows.length - 2 * LIST_MAX} more endings`] : []),
            '',
            'Largest files:',
            ...largest.map(
              ([file, size]) =>
                `${file}: ${size} bytes${lines.has(file) ? `, ${counted(lines.get(file)!, 'line')}` : ''}`,
            ),
            ...(over.length > 0
              ? ['', `(${counted(over.length, 'file')} over ${FILE_MAX_BYTES} bytes: no tool reads them.)`]
              : []),
          ].join('\n')
        },
      }
    },
  })

export const projectTools = (reader: CodeReader): AgentTool[] => [
  projectOverview(reader),
  listDependencies(reader),
  fileStats(reader),
]
