// What a link shows, as plain text. Other people wrote parts of it, so nothing in it is read as Markdown or as a command.
import type { RunDetail, Story } from '@adlc/contracts'

const words = (name: string) => name.replaceAll('_', ' ')
const part = (title: string, lines: readonly string[]) => (lines.length > 0 ? ['', title, ...lines] : [])

export function storyText(story: Story): string {
  const { assignee, description, acceptanceCriteria, labels } = story
  return [
    `${story.key}  ${story.title}`,
    '',
    `Status: ${words(story.status)}`,
    `Priority: ${story.priority}`,
    `Assigned to: ${assignee?.displayName ?? 'nobody'}`,
    ...(story.dueDate ? [`Due: ${story.dueDate}`] : []),
    ...(labels.length > 0 ? [`Labels: ${labels.join(', ')}`] : []),
    ...(story.isBlocked ? [`Blocked: ${story.blockedReason ?? 'yes'}`] : []),
    ...part('Description', description ? [description] : []),
    ...part(
      'Acceptance criteria',
      acceptanceCriteria.map(({ text, met }) => `${met ? '[x]' : '[ ]'} ${text}`),
    ),
    '',
  ].join('\n')
}

export function runText(
  { run, steps }: Pick<RunDetail, 'run' | 'steps'>,
  story: Pick<Story, 'key' | 'title'> | null,
): string {
  return [
    `Run of ${run.workflowName}`,
    '',
    ...(story ? [`Story: ${story.key}  ${story.title}`] : []),
    `Status: ${words(run.status)}`,
    `Asked for: ${run.createdAt.slice(0, 16).replace('T', ' ')} UTC`,
    ...part(
      'Steps',
      steps.map(({ label, status }) => `${label}: ${words(status)}`),
    ),
    '',
  ].join('\n')
}
