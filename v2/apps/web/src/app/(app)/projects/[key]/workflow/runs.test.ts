import type { Actor, Run, RunList, WorkflowDetail } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { WorkflowView } from './[id]/WorkflowView.tsx'
import { mergeRuns, runQuery, runStatusOf } from './runs.ts'
import { RunFilters, RunRows } from './RunRows.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {} }) }))

const LEAD: Actor = { userId: 'me', orgRole: 'member', projectRole: 'lead' }
const run = (n: number, values: Partial<Run> = {}) =>
  ({
    id: `r${n}`,
    workflowName: 'Delivery',
    prompt: null,
    status: 'running',
    createdAt: `2026-12-22T09:0${n}:00.000Z`,
    ...values,
  }) as Run
const page = (numbers: number[], nextCursor: string | null): RunList => ({
  runs: numbers.map((n) => run(n)),
  nextCursor,
})
const ids = ({ runs }: RunList) => runs.map(({ id }) => id)

it('takes a status from the address, and nothing else', () => {
  expect(runStatusOf('failed')).toBe('failed')
  for (const value of [undefined, '', 'nope', ['failed', 'running']]) expect(runStatusOf(value)).toBeNull()
  expect(runQuery(null)).toBe('')
  expect(runQuery('failed')).toBe('?status=failed')
  expect(runQuery('failed', 'r1')).toBe('?status=failed&before=r1')
})

it('keeps older runs when a live refresh brings a new first page', () => {
  const loaded = { ...page([5, 4, 3, 2], 'r2') }
  const shown = mergeRuns(page([6, 5], 'r5'), loaded)
  expect(ids(shown)).toEqual(['r6', 'r5', 'r4', 'r3', 'r2'])
  expect(shown.nextCursor).toBe('r2')
  expect(mergeRuns(page([5, 4], 'r4'), null).nextCursor).toBe('r4')
})

it('drops a run that no longer has the status', () => {
  // r5 left the first page although r4 is still on it.
  expect(ids(mergeRuns(page([6, 4], 'r4'), page([6, 5, 4, 3], null)))).toEqual(['r6', 'r4', 'r3'])
  // The first page is all there is.
  expect(ids(mergeRuns(page([4], null), page([4, 3], null)))).toEqual(['r4'])
  expect(ids(mergeRuns(page([], null), page([4], null)))).toEqual([])
})

const rows = (props: Partial<Parameters<typeof RunRows>[0]>) =>
  renderToStaticMarkup(createElement(RunRows, { projectKey: 'DEMO', status: null, page: page([], null), ...props }))

it('lists runs, linked to their page', () => {
  const html = rows({
    page: { runs: [run(2, { prompt: 'Fix it', status: 'awaiting_approval' }), run(1)], nextCursor: 'r1' },
  })
  for (const text of [
    'href="/projects/DEMO/workflow/runs/r2"',
    '>Fix it<',
    'Delivery, 2026-12-22 09:02 UTC',
    '>awaiting approval<',
    'Load more',
  ]) {
    expect(html).toContain(text)
  }
  expect(rows({ page: page([1], null) })).not.toContain('Load more')
})

it('says so when there are no runs, and offers to drop the filter', () => {
  expect(rows({})).toContain('No runs yet')
  expect(rows({ status: 'failed' })).toMatch(/No such runs.*href="\/projects\/DEMO\/workflow".*Show all runs/)
})

it('marks the current filter', () => {
  const html = renderToStaticMarkup(createElement(RunFilters, { projectKey: 'DEMO', status: 'failed' }))
  expect(html.match(/aria-current/g)).toHaveLength(1)
  expect(html).toMatch(/aria-current="true"[^>]*href="[^"]*\?status=failed"/)
})

it('shows a workflow', () => {
  const workflow = {
    name: 'Delivery',
    description: 'From plan to merge',
    isDefault: true,
    source: 'builtin',
    version: 3,
    spec: { nodes: [{ id: 'a', kind: 'trigger', label: 'Go', data: {} }], edges: [] },
  } as unknown as WorkflowDetail
  const html = renderToStaticMarkup(createElement(WorkflowView, { projectKey: 'DEMO', actor: LEAD, workflow }))
  for (const text of ['Delivery</h2>', 'From plan to merge', '>default<', '>builtin<', 'version 3', 'Go, Trigger']) {
    expect(html).toContain(text)
  }
})
