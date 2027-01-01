// Links that open VS Code in the folder of a project and show what they are about (#238). Anybody can make such a link, so
// it holds only names. It says which platform it is for, and never changes the one that VS Code uses.
import { z } from 'zod'
import { PROJECT_KEY_PATTERN } from './projects.js'
import { EXTENSION_ID } from './runs.js'

/** What a link is about: a project, or a story or a run in it. */
export const OpenTargetSchema = z
  .object({
    project: z.string().regex(PROJECT_KEY_PATTERN),
    /** The number of the story. */
    story: z.coerce.number().int().positive().optional(),
    run: z.uuid().optional(),
  })
  .refine(({ story, run }) => story === undefined || run === undefined)
export type OpenTarget = z.infer<typeof OpenTargetSchema>

const queryOf = ({ project, story, run }: OpenTarget) =>
  [`project=${project}`, story !== undefined && `story=${story}`, run && `run=${run}`].filter(Boolean).join('&')

/** @param platform The address of the web app that the link comes from. */
export const openLinkFor = (platform: string, target: OpenTarget): string =>
  `vscode://${EXTENSION_ID}/open?platform=${encodeURIComponent(platform)}&${queryOf(target)}`

/** The page of the web app that opens VS Code. It is the link to send to somebody, who may not have VS Code yet. */
export function openPageFor({ project, story, run }: OpenTarget): `/projects/${string}` {
  const query = story !== undefined ? `?story=${story}` : run ? `?run=${run}` : ''
  return `/projects/${project}/open${query}`
}
