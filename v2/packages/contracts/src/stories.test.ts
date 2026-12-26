import { describe, expect, it } from 'vitest'
import {
  BoardColumnsSchema,
  CreateStoryInputSchema,
  CreateTaskInputSchema,
  DEFAULT_BOARD_COLUMNS,
  findTransition,
  IssueLinkSchema,
  MyTaskListSchema,
  MAX_LABEL_LENGTH,
  MAX_STORY_LABELS,
  STORY_PRIORITIES,
  STORY_STATUSES,
  STORY_TRANSITIONS,
  storyKey,
  StoryActivityKindSchema,
  TASK_STATUSES,
  TransitionStoryInputSchema,
  UpdateStoryInputSchema,
  UpdateTaskInputSchema,
  type StoryStatus,
} from '@adlc/contracts'

describe('value lists', () => {
  it('hold the agreed values', () => {
    expect(STORY_STATUSES).toEqual(['draft', 'ready', 'in_progress', 'in_review', 'done'])
    expect(STORY_PRIORITIES).toEqual(['critical', 'high', 'medium', 'low'])
    expect(TASK_STATUSES).toEqual(['todo', 'in_progress', 'done'])
  })

  it('refuse an unknown activity', () => {
    expect(StoryActivityKindSchema.safeParse('commented').success).toBe(false)
  })
})

describe('transitions', () => {
  const ALLOWED: Record<StoryStatus, StoryStatus[]> = {
    draft: ['ready'],
    ready: ['draft', 'in_progress'],
    in_progress: ['ready', 'in_review'],
    in_review: ['in_progress', 'done'],
    done: ['in_progress'],
  }

  it.each(STORY_STATUSES)('from %s go only where they may', (from) => {
    expect(STORY_STATUSES.filter((to) => findTransition(from, to)).sort()).toEqual([...ALLOWED[from]].sort())
  })

  it('leave planning, approval and reopening to a lead', () => {
    const byLead = STORY_TRANSITIONS.filter(({ by }) => by === 'lead').map(({ from, to }) => `${from} > ${to}`)
    expect(byLead).toEqual(['draft > ready', 'ready > draft', 'in_review > done', 'done > in_progress'])
  })
})

describe('CreateStoryInput', () => {
  it('needs only a title', () => {
    expect(CreateStoryInputSchema.parse({ title: '  Add login ' })).toEqual({
      title: 'Add login',
      description: '',
      acceptanceCriteria: [],
      status: 'draft',
      priority: 'medium',
      labels: [],
      dueDate: null,
    })
  })

  it('writes labels in one way and drops duplicates', () => {
    const labels = ['Needs Migration', 'needs-migration', ' API ', 'a, b']
    expect(CreateStoryInputSchema.parse({ title: 'A', labels }).labels).toEqual(['needs-migration', 'api', 'a-b'])
  })

  it.each([
    ['an empty title', { title: '  ' }],
    ['a status it cannot start in', { status: 'done' }],
    ['an empty label', { labels: [' - '] }],
    ['a long label', { labels: ['a'.repeat(MAX_LABEL_LENGTH + 1)] }],
    ['too many labels', { labels: Array.from({ length: MAX_STORY_LABELS + 1 }, (_, i) => `l${i}`) }],
    ['a day that does not exist', { dueDate: '2026-02-30' }],
    ['a due date with a time', { dueDate: '2026-12-22T09:00:00.000Z' }],
    ['an empty criterion', { acceptanceCriteria: [''] }],
    ['an unknown field', { assignee: 'ada' }],
  ])('refuses %s', (_name, change) => {
    expect(CreateStoryInputSchema.safeParse({ title: 'A', ...change }).success).toBe(false)
  })
})

describe('changing a story', () => {
  it('changes only the fields that are given', () => {
    expect(UpdateStoryInputSchema.parse({ version: 3, dueDate: null })).toEqual({ version: 3, dueDate: null })
  })

  it.each([
    ['an edit without a version', { title: 'B' }],
    ['a status, which needs a transition', { version: 1, status: 'done' }],
    ['a reason on a story that is not blocked', { version: 1, isBlocked: false, blockedReason: 'Waiting' }],
  ])('refuses %s', (_name, input) => {
    expect(UpdateStoryInputSchema.safeParse(input).success).toBe(false)
  })

  it('needs a version and a known status for a transition', () => {
    expect(TransitionStoryInputSchema.safeParse({ version: 1, to: 'ready' }).success).toBe(true)
    expect(TransitionStoryInputSchema.safeParse({ to: 'ready' }).success).toBe(false)
    expect(TransitionStoryInputSchema.safeParse({ version: 1, to: 'cancelled' }).success).toBe(false)
  })
})

describe('tasks', () => {
  const issue = { provider: 'github', issueId: 'octocat/hello.world#42', url: 'https://github.com/octocat/x/issues/42' }

  it('need only a title, and can link to a GitHub issue', () => {
    expect(CreateTaskInputSchema.parse({ title: 'Write tests' })).toMatchObject({ assigneeId: null, issue: null })
    expect(CreateTaskInputSchema.parse({ title: 'Write tests', issue }).issue).toEqual(issue)
  })

  it.each([
    ['another provider', { provider: 'gitlab' }],
    ['an issue without a repository', { issueId: '42' }],
    ['a link that is not https', { url: 'javascript:alert(1)' }],
  ])('refuse %s', (_name, change) => {
    expect(IssueLinkSchema.safeParse({ ...issue, ...change }).success).toBe(false)
  })

  it('refuse an edit without a version', () => {
    expect(UpdateTaskInputSchema.safeParse({ status: 'done' }).success).toBe(false)
  })
})

describe('board columns', () => {
  it('show every status by default', () => {
    expect(BoardColumnsSchema.parse(DEFAULT_BOARD_COLUMNS).map(({ status }) => status)).toEqual([...STORY_STATUSES])
  })

  it('can be renamed, reordered and hidden', () => {
    const columns = [
      { status: 'done', name: 'Shipped' },
      { status: 'ready', name: 'Next' },
    ]
    expect(BoardColumnsSchema.parse(columns)).toEqual(columns)
  })

  it.each([
    ['no columns', []],
    ['two columns for one status', [DEFAULT_BOARD_COLUMNS[0], { status: 'draft', name: 'Ideas' }]],
    ['a column without a name', [{ status: 'draft', name: ' ' }]],
  ])('refuse %s', (_name, columns) => {
    expect(BoardColumnsSchema.safeParse(columns).success).toBe(false)
  })
})

it('names a story by its project and number', () => {
  expect(storyKey('DEMO', 42)).toBe('DEMO-42')
})

it('names the story of a task of mine', () => {
  const now = new Date().toISOString()
  const task = {
    id: crypto.randomUUID(),
    storyId: crypto.randomUUID(),
    number: 1,
    title: 'Form',
    description: '',
    status: 'todo',
    assignee: null,
    issue: null,
    rank: 1,
    version: 1,
    createdBy: null,
    createdAt: now,
    updatedAt: now,
  }
  const story = { projectKey: 'DEMO', storyKey: 'DEMO-4', storyNumber: 4, storyTitle: 'Login' }
  expect(MyTaskListSchema.parse({ tasks: [{ ...task, ...story }] }).tasks[0]).toMatchObject(story)
  expect(MyTaskListSchema.safeParse({ tasks: [task] }).success).toBe(false)
})
