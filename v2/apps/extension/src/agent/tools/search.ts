// The tools of the coding agent that find files and text.
import picomatch from 'picomatch'
import { z } from 'zod'
import { FILE_MAX_BYTES, kindOf } from '../changes.js'
import { listFiles } from '../listing.js'
import type { AgentFolder } from '../paths.js'
import { searchText } from '../search.js'
import { defineTool, ToolError, type AgentTool } from '../tool.js'

export interface Finder {
  folder: AgentFolder
  /** The program, as the Git extension of VS Code found it. */
  git: () => Promise<string | null>
}

const RESULTS_DEFAULT = 200
const RESULTS_MAX = 1_000
const limit = z
  .int()
  .min(1)
  .max(RESULTS_MAX)
  .optional()
  .describe(`At most so many results. ${RESULTS_DEFAULT} when left out.`)
const where = z
  .string()
  .min(1)
  .max(1_000)
  .optional()
  .describe('A file or folder to look in. The open folder when left out.')
const LEFT_OUT = 'What git ignores and files that usually hold secrets are left out.'

/** The files in a place, by their path from the open folder. */
export async function filesIn({ folder, git }: Finder, given: string, signal: AbortSignal) {
  const { path, full } = await folder.locate(given)
  const found = await kindOf({ path, full })
  if (!found) throw new ToolError(`There is no file or folder ${path}.`)
  const files = await listFiles(folder, git, signal)
  if (found.kind === 'file') return { path, files: [path] }
  return { path, files: path ? files.filter((file) => file.startsWith(`${path}/`)) : files }
}

export const matcher = (pattern: string) => picomatch(pattern.replaceAll('\\', '/').replace(/^\.\//, ''), { dot: true })

const searchFiles = (finder: Finder) =>
  defineTool({
    name: 'search_files',
    description: `Finds lines that match a regular expression (JavaScript). Gives path:line: text. ${LEFT_OUT}`,
    input: z.strictObject({
      pattern: z.string().min(1).max(1_000),
      path: where,
      files: z.string().min(1).max(500).optional().describe('Only files that match, such as *.ts or src/**/*.py.'),
      ignore_case: z.boolean().optional(),
      plain: z.boolean().optional().describe('The pattern is plain text and no regular expression.'),
      limit,
    }),
    changes: false,
    async prepare({ pattern, path = '.', files: only, ignore_case, plain, limit = RESULTS_DEFAULT }) {
      const place = await finder.folder.locate(path)
      return {
        label: `Search for ${pattern}${place.path ? ` in ${place.path}` : ''}`,
        async run(signal) {
          const { files } = await filesIn(finder, path, signal)
          // A pattern without a folder counts for names anywhere.
          const wanted = only ? matcher(only.includes('/') ? only : `**/${only}`) : () => true
          const { hits, isCut, large } = await searchText(
            {
              root: finder.folder.root,
              paths: files.filter((file) => wanted(file)),
              pattern: plain ? pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') : pattern,
              flags: ignore_case ? 'i' : '',
              maxHits: limit,
              maxBytes: FILE_MAX_BYTES,
            },
            signal,
          )
          const notes = [
            ...(isCut ? [`There are more. Only the first ${limit} are shown.`] : []),
            ...(large > 0 ? [`${large} files over ${FILE_MAX_BYTES} bytes were left out.`] : []),
          ]
          const lines = hits.map(({ path, line, text }) => `${path}:${line}: ${text}`)
          if (lines.length === 0) lines.push('Nothing was found.')
          return [...lines, ...(notes.length > 0 ? ['', `(${notes.join(' ')})`] : [])].join('\n')
        },
      }
    },
  })

const globFiles = (finder: Finder) =>
  defineTool({
    name: 'glob_files',
    description: `Finds files by a pattern for their path, such as **/*.test.ts. ${LEFT_OUT}`,
    input: z.strictObject({
      pattern: z.string().min(1).max(500).describe('From the folder in path.'),
      path: where,
      limit,
    }),
    changes: false,
    async prepare({ pattern, path = '.', limit = RESULTS_DEFAULT }) {
      if (pattern.split(/[\\/]/).includes('..')) throw new ToolError('The pattern must not hold ..')
      const place = await finder.folder.locate(path)
      return {
        label: `Find ${pattern}${place.path ? ` in ${place.path}` : ''}`,
        async run(signal) {
          const { files } = await filesIn(finder, path, signal)
          const isWanted = matcher(pattern)
          const found = files.filter((file) => isWanted(place.path ? file.slice(place.path.length + 1) : file))
          if (found.length === 0) return 'Nothing was found.'
          const more = found.length - limit
          return [
            ...found.slice(0, limit),
            ...(more > 0 ? ['', `(${more} more are not shown. The limit is ${limit}.)`] : []),
          ].join('\n')
        },
      }
    },
  })

export const searchTools = (finder: Finder): AgentTool[] => [searchFiles(finder), globFiles(finder)]
