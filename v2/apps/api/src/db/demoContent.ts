// A little work for the demo project, so that its pages are not empty. Everything in it is made up.
import { QUICK_FIX } from './catalog.js'
import type { memoryItems, runs, stories, storyActivity, storyTasks } from './schema.js'

/** Fixed ids, so that adding the rows twice cannot make copies. */
const idOf = (group: number, n: number) => `7c1e2a90-3b4d-4e5f-8a6b-${group}${String(n).padStart(11, '0')}`
const STORY = 1
const TASK = 2
const MEMORY = 3
const RUN = 4

const day = (n: number, clock = '09:00') => new Date(`2026-12-${String(n).padStart(2, '0')}T${clock}:00Z`)

const STORIES = [
  { title: 'Pay with a saved card', status: 'done', priority: 'high', labels: ['payments'], who: 'developer' },
  { title: 'Retry a payment that failed', status: 'in_progress', priority: 'high', labels: ['payments'], who: 'admin' },
  { title: 'Show the order history', status: 'in_review', priority: 'medium', labels: ['orders'], who: 'developer' },
  { title: 'Sign in with a passkey', status: 'ready', priority: 'high', labels: ['auth'], who: 'admin' },
  { title: 'Send a receipt by email', status: 'ready', priority: 'medium', labels: ['email'], who: 'owner' },
  { title: 'Export orders as CSV', status: 'draft', priority: 'low', labels: ['orders'], who: null },
] as const

/** The story (by number), and the task. */
const TASKS = [
  [1, 'Store the card token', 'done'],
  [2, 'Add a retry endpoint', 'done'],
  [2, 'Wait longer after each try', 'in_progress'],
  [3, 'List the orders by page', 'done'],
  [4, 'Register a passkey', 'todo'],
  [5, 'Write the email template', 'todo'],
] as const

const MEMORIES = [
  ['convention', 'Amounts are integers', 'Money is stored in cents, never as a fraction.', ['payments']],
  [
    'decision',
    'Retry a payment three times',
    'After the third failure the customer chooses another card.',
    ['payments'],
  ],
  [
    'learning',
    'Give connections back',
    'A route that throws must still release its database connection.',
    ['database'],
  ],
  ['note', 'Test cards', 'The payment sandbox accepts only the test cards from its documentation.', ['payments']],
  ['convention', 'Dates are in UTC', 'Dates are saved in UTC and shown in the time zone of the reader.', ['dates']],
] as const

/** Finished runs only: nothing is waiting for the orchestrator. The failed one is in debugExample.ts. */
const RUNS = [
  [1, 'completed', 'Example: store the card token.'],
  [3, 'completed', 'Example: list the orders by page.'],
  [2, 'cancelled', 'Example: add a retry endpoint.'],
  [2, 'completed', 'Example: add a retry endpoint, second try.'],
] as const

export interface DemoPeople {
  admin: string
  owner: string
  developer: string
}

/** The rows of the example. seed.ts adds them once. */
export function demoContent(projectId: string, people: DemoPeople) {
  const storyRows: (typeof stories.$inferInsert)[] = STORIES.map(({ who, labels, ...story }, i) => ({
    ...story,
    id: idOf(STORY, i + 1),
    projectId,
    number: i + 1,
    labels: [...labels],
    description: 'An example story.',
    acceptanceCriteria: [{ id: 'works', text: 'It works on a phone', met: story.status === 'done' }],
    assigneeId: who && people[who],
    rank: i + 1,
    nextTaskNumber: TASKS.filter(([story]) => story === i + 1).length + 1,
    createdById: people.owner,
    createdAt: day(i + 1),
    updatedAt: day(i + 1),
  }))
  const taskRows: (typeof storyTasks.$inferInsert)[] = TASKS.map(([story, title, status], i) => ({
    id: idOf(TASK, i + 1),
    storyId: idOf(STORY, story),
    number: TASKS.slice(0, i + 1).filter(([other]) => other === story).length,
    title,
    status,
    assigneeId: storyRows[story - 1]!.assigneeId,
    rank: i + 1,
    createdById: people.owner,
    createdAt: day(story, '10:00'),
    updatedAt: day(story, '10:00'),
  }))
  const activityRows: (typeof storyActivity.$inferInsert)[] = storyRows.flatMap(({ id, status, createdAt }, i) => [
    { storyId: id!, kind: 'created' as const, actorId: people.owner, createdAt: createdAt! },
    ...(status === 'draft'
      ? []
      : [
          {
            storyId: id!,
            kind: 'status_changed' as const,
            actorId: people.owner,
            data: { from: 'draft', to: status },
            createdAt: day(i + 1, '11:00'),
          },
        ]),
  ])
  const memoryRows: (typeof memoryItems.$inferInsert)[] = MEMORIES.map(([kind, title, content, tags], i) => ({
    id: idOf(MEMORY, i + 1),
    projectId,
    scope: 'project',
    kind,
    title,
    content,
    tags: [...tags],
    pinned: i === 0,
    createdById: people.owner,
    createdAt: day(i + 1),
    updatedAt: day(i + 1),
  }))
  const runRows: (typeof runs.$inferInsert)[] = RUNS.map(([story, status, prompt], i) => ({
    id: idOf(RUN, i + 1),
    projectId,
    storyId: idOf(STORY, story),
    workflowVersion: 1,
    workflowName: QUICK_FIX.name,
    specSnapshot: QUICK_FIX,
    driver: 'orchestrator',
    origin: 'web',
    status,
    userId: people.developer,
    prompt,
    createdAt: day(i + 2, '12:00'),
    startedAt: day(i + 2, '12:00'),
    finishedAt: day(i + 2, '12:04'),
    updatedAt: day(i + 2, '12:04'),
  }))
  return { stories: storyRows, tasks: taskRows, activity: activityRows, memories: memoryRows, runs: runRows }
}
