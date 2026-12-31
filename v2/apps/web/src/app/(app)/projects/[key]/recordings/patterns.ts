// Mistakes that rules found in recordings, without React: their words, and the first text of a memory item about one.
import type {
  AgentList,
  RecordingInsights,
  RunPattern,
  RunPatternKind,
  StoryList,
  SummarySentence,
} from '@adlc/contracts'
import type { MemoryFormValues, StoryRef } from '../memory/memory.ts'

export const PATTERN_WORDS: Record<RunPatternKind, string> = {
  command_failed_again: 'command failed again',
  file_edited_again: 'changed back and forth',
  tests_removed: 'tests removed or skipped',
  plan_not_followed: 'plan not followed',
  gate_failed_again: 'gate failed again',
}

export const PART_WORDS: Record<SummarySentence['part'], string> = {
  done: 'What was done',
  wrong: 'What went wrong',
  left: 'What is left',
}

/** The sentences that the list of mistakes does not already have. */
export const besidePatterns = ({ summary, patterns }: RecordingInsights): SummarySentence[] =>
  summary.filter(({ text }) => !patterns.some((pattern) => pattern.text === text))

const TITLE_MAX = 200
const short = (text: string) => (text.length > 120 ? `${text.slice(0, 119)}…` : text)

/** What a memory item about it could say. The person adds what agents should do instead. */
export function draftOf({
  kind,
  subject,
  text,
}: Pick<RunPattern, 'kind' | 'subject' | 'text'>): Pick<MemoryFormValues, 'kind' | 'title' | 'content'> {
  const what = short(subject.replace(/\s+/g, ' ').trim())
  const [memoryKind, title] = (
    {
      command_failed_again: ['learning', `"${what}" fails again and again`],
      file_edited_again: ['learning', `${what} is changed back and forth`],
      tests_removed: ['convention', 'Do not remove or skip tests'],
      plan_not_followed: ['convention', 'Stay with the files that the plan names'],
      gate_failed_again: ['learning', `"${what}" fails for the same reason`],
    } as const
  )[kind]
  return { kind: memoryKind, title: title.slice(0, TITLE_MAX), content: `${text}\n\nWhat to do instead: ` }
}

/** The id of each agent by its name in runs. */
export const agentIds = ({ agents }: AgentList): Record<string, string> =>
  Object.fromEntries(agents.map(({ id, slug }) => [slug, id]))

/** Only what the form for memory needs, so that no description of a story goes to the browser. */
export const storyRefs = ({ stories }: StoryList): StoryRef[] =>
  stories.map(({ id, number, key, title, assignee }) => ({ id, number, key, title, assignee }))
