import type { MyRunList, Story } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, expect, it, vi } from 'vitest'
import { RowListSkeleton } from '../../components/RowList.tsx'
import PageError from './error.tsx'
import { MyStories } from './MyStories.tsx'
import { RecentRuns } from './RecentRuns.tsx'
import { Loaded, Section } from './Section.tsx'

const redirect = new Error('NEXT_REDIRECT')
vi.mock('next/navigation.js', () => ({
  useRouter: () => ({ refresh: () => {} }),
  unstable_rethrow: (error: unknown) => {
    if (error === redirect) throw error
  },
}))
afterEach(() => vi.restoreAllMocks())

const story = (number: number, status: Story['status'], isBlocked = false) =>
  ({
    id: `${number}`,
    key: `DEMO-${number}`,
    number,
    title: `Story ${number}`,
    status,
    priority: 'high',
    isBlocked,
  }) as Story
const stories = (list: Story[]) => renderToStaticMarkup(createElement(MyStories, { stories: list }))

it('shows my open stories, linked to their page', () => {
  const html = stories([story(1, 'in_progress', true), story(12, 'done')])
  for (const text of ['Story 1<', 'DEMO-1,', '>in progress<', '>blocked<', 'href="/projects/DEMO/stories/1"']) {
    expect(html).toContain(text)
  }
  expect(html).not.toContain('Story 12')
})

it('shows the first 8 stories, and says how many there are', () => {
  const html = stories(Array.from({ length: 9 }, (_, n) => story(n + 1, 'ready')))
  expect(html.match(/<li/g)).toHaveLength(8)
  expect(html).toContain('Showing 8 of 9 open stories.')
})

it('says so when there are no open stories', () => {
  for (const list of [[], [story(1, 'done')]]) expect(stories(list)).toContain('No open stories')
})

type Entry = MyRunList['runs'][number]
const run = (values: Partial<Entry['run']>, of: Entry['story'] = null) =>
  ({
    run: { id: 'r', workflowName: 'Delivery', prompt: null, createdAt: '2026-12-22T09:05:30.000Z', ...values },
    projectKey: 'OPS',
    story: of,
  }) as Entry
const runs = (list: Entry[]) => renderToStaticMarkup(createElement(RecentRuns, { runs: list }))

it('names a run after its story, else its prompt, else its workflow', () => {
  const html = runs([run({ status: 'awaiting_approval' }, { key: 'OPS-4', title: 'Login' })])
  for (const text of [
    'OPS-4 Login',
    '>awaiting approval<',
    '2026-12-22 09:05 UTC',
    'href="/projects/OPS/workflow/runs/r"',
  ]) {
    expect(html).toContain(text)
  }
  expect(runs([run({ status: 'failed', prompt: 'Fix the typo' })])).toContain('>Fix the typo<')
  expect(runs([run({ status: 'completed' })])).toContain('>Delivery<')
})

it('says so when there are no runs', () => {
  expect(runs([])).toContain('No runs yet')
})

it('shows an error in place of the part that failed, but lets a redirect through', async () => {
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const load = (error: Error) => Loaded({ title: 'Recent runs', load: () => Promise.reject(error) })
  const html = renderToStaticMarkup(await load(new Error('The API answered 500')))
  expect(html).toMatch(/role="alert">Recent runs couldn&#x27;t be loaded/)
  expect(html).toContain('Retry')
  expect(html).not.toContain('500')
  expect(log).toHaveBeenCalledOnce()
  await expect(load(redirect)).rejects.toBe(redirect)
  expect(await Loaded({ title: 'Recent runs', load: async () => 'fine' })).toBe('fine')
})

it('shows a skeleton under the title while a part loads', () => {
  const html = renderToStaticMarkup(
    createElement(Section, {
      title: 'Recent runs',
      skeleton: createElement(RowListSkeleton, { label: 'Loading recent runs' }),
      load: () => new Promise<never>(() => {}),
    }),
  )
  expect(html).toContain('Recent runs</h2>')
  expect(html).toMatch(/role="status" aria-busy="true"[^>]*><span class="sr-only">Loading recent runs</)
})

it('offers to try again when a whole page fails, without the message of the error', () => {
  const error = Object.assign(new Error('The API answered 500'), { digest: 'abc123' })
  const html = renderToStaticMarkup(createElement(PageError, { error, reset: () => {} }))
  for (const text of ['role="alert"', 'Reference: abc123', 'Try again</button>']) expect(html).toContain(text)
  expect(html).not.toContain('500')
})
