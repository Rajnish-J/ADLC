// Pull requests without React: what the page says about them, and the values of their forms.
import {
  OpenPullRequestInputSchema,
  PULL_REQUEST_BODY_MAX,
  PULL_REQUEST_TITLE_MAX,
  type MergeMethod,
  type OpenPullRequestInput,
  type PullRequestDetail,
  type RunDetail,
  type Story,
} from '@adlc/contracts'
import { z } from 'zod'
import { errorsOf, type FormResult } from '../../../../../lib/forms.ts'

export interface PullValues {
  title: string
  body: string
  head: string
  base: string
  draft: boolean
}

export function toPullInput(values: PullValues): FormResult<PullValues, OpenPullRequestInput> {
  const { data, error } = OpenPullRequestInputSchema.safeParse(values)
  if (data) return { input: data }
  const isSame = values.head === values.base
  return {
    errors: errorsOf(error.issues, {
      title: `Write a title of up to ${PULL_REQUEST_TITLE_MAX} characters.`,
      body: 'This text is too long for GitHub.',
      head: 'Use a valid branch name, such as fix/login.',
      base: isSame ? 'Choose two different branches.' : 'Use a valid branch name, such as main.',
      draft: 'Choose whether it is a draft.',
    }),
  }
}

/** The pull request that is there already, when the API names it. */
export const existingPull = (details: unknown) =>
  z.object({ number: z.int(), url: z.url().startsWith('https://') }).safeParse(details).data ?? null

/** So that the summary of a long run leaves room for what the person adds. */
const SUMMARY_MAX = 10_000
const cut = (text: string, max: number) => (text.length <= max ? text : `${text.slice(0, max)}…`)

/**
 * The pull request for the work of a run, with the story and the last words of an agent. Null while there is nothing to
 * open: the run is not complete, or it is not known on which branch it worked.
 */
export function pullOfRun(
  { run, steps, changes }: Pick<RunDetail, 'run' | 'steps' | 'changes'>,
  story: (Pick<Story, 'key' | 'title'> & Partial<Pick<Story, 'description'>>) | null,
  base: string | null,
): PullValues | null {
  const head = changes?.branch
  if (run.status !== 'completed' || !head || head === base) return null
  const last = steps.filter(({ kind, status, output }) => kind === 'agent' && status === 'succeeded' && output?.trim())
  const summary = last.at(-1)?.output?.trim()
  const firstLine = (run.prompt ?? '').trim().split('\n')[0] || head
  const parts = [
    ...(story?.description?.trim() ? [`## Story\n\n${cut(story.description.trim(), SUMMARY_MAX)}`] : []),
    ...(summary ? [`## What was done\n\n${cut(summary, SUMMARY_MAX)}`] : []),
  ]
  return {
    title: cut(story ? `${story.key}: ${story.title}` : firstLine, PULL_REQUEST_TITLE_MAX - 1),
    body: parts.join('\n\n').slice(0, PULL_REQUEST_BODY_MAX),
    head,
    base: base ?? '',
    draft: false,
  }
}

export const METHODS: { value: MergeMethod; label: string; hint: string }[] = [
  { value: 'merge', label: 'Merge commit', hint: 'Keeps every commit, and adds one that joins them.' },
  { value: 'squash', label: 'Squash', hint: 'Makes one commit of all of them.' },
  {
    value: 'rebase',
    label: 'Rebase',
    hint: 'Puts the commits one after the other on the target, without a joining one.',
  },
]

/** What GitHub thinks of a merge now. `stops` when it cannot work, so nobody has to try. */
export function mergeNote({ state, merge, base }: Pick<PullRequestDetail, 'state' | 'merge' | 'base'>): {
  text: string
  stops: boolean
} {
  if (state !== 'open') return { text: `It is ${state} already.`, stops: true }
  switch (merge) {
    case 'ready':
      return { text: 'GitHub says that it can be merged.', stops: false }
    case 'conflicts':
      return {
        text: `It changes the same lines as ${base}. Bring ${base} into the branch, resolve the conflicts and push.`,
        stops: true,
      }
    case 'draft':
      return { text: 'It is still a draft. Mark it as ready for review at GitHub first.', stops: true }
    case 'blocked':
      return {
        text: `The branch ${base} still needs a review or a check. GitHub refuses the merge until it is there, unless your account may skip it.`,
        stops: false,
      }
    case 'unstable':
      return {
        text: 'A check has not passed. The branch does not need it, so you can merge all the same.',
        stops: false,
      }
    case 'behind':
      return { text: `It does not have the newest commits of ${base}, which that branch wants.`, stops: false }
    case 'unknown':
      return { text: 'GitHub has not looked yet whether it fits. You can try.', stops: false }
  }
}
