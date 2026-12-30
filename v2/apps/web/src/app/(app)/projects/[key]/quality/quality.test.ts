import type { Measured, Score, Scorecard, Trend } from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  aboutOf,
  besideMeasure,
  endedText,
  measureFilterOf,
  measureHref,
  measureOf,
  MEASURES,
  pointText,
  runsPath,
  runValueText,
  scorecardPath,
  scorecardQueryOf,
  scorecardRows,
  scorecardsHref,
  ticksFor,
  tickText,
  trendRows,
  valueText,
} from './quality.ts'
import { ScorecardTable } from './scorecards/ScorecardTable.tsx'
import { partsOf } from './scorecards/TrendChart.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const value = (number: number, runs = 20): Measured => ({ kind: 'value', value: number, runs })
const TOO_FEW: Measured = { kind: 'too_few', runs: 4 }
const NOT_REPORTED: Measured = { kind: 'not_reported' }
const score = (measures: Partial<Score['measures']> = {}, values: Partial<Score> = {}): Score => ({
  ended: { completed: 15, failed: 5, cancelled: 0, expired: 0 },
  measures: {
    finished: value(0.75),
    first_try: value(0.5),
    gates_passed: value(0.9),
    tests_green: value(0.8),
    rework: value(0.4),
    working_time: value(125_000),
    tool_calls: NOT_REPORTED,
    tokens: NOT_REPORTED,
    policy_problems: TOO_FEW,
    ...measures,
  },
  runsWithLostTests: 0,
  problems: { note: 0, approval: 0, block: 0 },
  ...values,
})

describe('Numbers', () => {
  it('have the form of their measure', () => {
    expect(valueText('finished', 0.754)).toBe('75%')
    expect(valueText('working_time', 125_000)).toBe('2 min 5 s')
    expect(runValueText('finished', { value: 1 })).toBe('yes')
    expect(runValueText('finished', { value: 0 })).toBe('no')
    expect(runValueText('gates_passed', { value: 0.5 })).toBe('50%')
  })

  it('do not mix up zero, too few and not reported', () => {
    const texts = [value(0), TOO_FEW, NOT_REPORTED].map((measured) => pointText('tokens', measured))
    expect(texts[0]).toBe('0')
    expect(new Set(texts).size).toBe(3)
    for (const text of texts.slice(1)) expect(text).not.toMatch(/^0/)
  })

  it('say which runs are not counted', () => {
    expect(endedText({ completed: 3, failed: 1, cancelled: 0, expired: 0 }).apart).toBeNull()
    expect(endedText({ completed: 3, failed: 1, cancelled: 2, expired: 1 })).toEqual({
      counted: '3 finished, 1 failed',
      apart: 'Not counted: 2 cancelled, 1 never taken up',
    })
  })

  it('come with a warning when tests were removed or skipped', () => {
    expect(besideMeasure('tests_green', score({}, { runsWithLostTests: 1 }))).toContain('1 run ended with fewer')
    expect(besideMeasure('finished', score({}, { runsWithLostTests: 1 }))).toBeNull()
  })

  it.each(['finished', 'rework', 'working_time', 'tokens'] as const)('fit on the axis of %s', (measure) => {
    for (const highest of [0, 0.3, 1, 7, 999, 125_000]) {
      const ticks = ticksFor(measure, [highest])
      expect(ticks[0]).toBe(0)
      expect(ticks.at(-1)).toBeGreaterThanOrEqual(measure === 'finished' ? 1 : highest)
      expect(ticks.length).toBeLessThan(9)
      const texts = ticks.map((tick) => tickText(measure, tick))
      expect(new Set(texts).size).toBe(texts.length)
    }
  })
})

describe('Addresses', () => {
  it('leave out what is usual', () => {
    expect(scorecardsHref('DEMO')).toBe('/projects/DEMO/quality/scorecards')
    expect(scorecardsHref('DEMO', { days: 90, by: 'harness' })).toBe('/projects/DEMO/quality/scorecards')
    expect(measureHref('DEMO', 'first_try')).toBe('/projects/DEMO/quality/scorecards/first-try')
  })

  it.each([null, '', 'a&b=c', 'claude-code'])('keep what a number is about: %j', (of) => {
    const href = new URL(
      measureHref('DEMO', 'rework', { days: 30, by: 'model', of, version: 'v1', page: 2 }),
      'http://x',
    )
    expect(measureOf(href.pathname.split('/').at(-1)!)).toBe('rework')
    const filter = measureFilterOf(Object.fromEntries(href.searchParams))
    expect(filter).toMatchObject({ days: 30, by: 'model', of, page: 2 })
    const asked = new URL(runsPath('DEMO', 'rework', filter), 'http://x').searchParams
    expect(asked.get('of')).toBe(of)
    expect(asked.get('measure')).toBe('rework')
  })

  it('ignore what makes no sense', () => {
    const query = scorecardQueryOf({ days: '12', by: ['agent', 'model'] })
    expect(query).toEqual({ days: 90, by: 'harness' })
    expect(scorecardPath('DEMO', query)).toBe('/projects/DEMO/quality/scorecard?days=90&by=harness')
    expect(measureOf('people')).toBeNull()
    expect(measureFilterOf({ page: '-1' }).page).toBe(1)
  })
})

describe('The scorecard', () => {
  const scorecard: Scorecard = {
    days: 90,
    by: 'harness',
    all: score(),
    rows: [
      { name: 'claude-code', ...score({ finished: value(0.9) }) },
      { name: null, ...score({ finished: TOO_FEW }) },
    ],
  }
  const query = { days: 90, by: 'harness' } as const
  const shown = renderToStaticMarkup(createElement(ScorecardTable, { projectKey: 'DEMO', query, scorecard }))

  it('leads from each number to its runs, also from one that is missing', () => {
    const links = shown.match(/href="[^"]*"/g)!
    expect(links).toHaveLength(Object.keys(MEASURES).length * 3)
    expect(links).toContain('href="/projects/DEMO/quality/scorecards/finished?of=claude-code"')
    expect(links).toContain('href="/projects/DEMO/quality/scorecards/finished?of="')
    expect(shown).toContain('90%')
    expect(shown).toContain(aboutOf('harness', ''))
  })

  it('has the same in the export, with words for what is not known', () => {
    const [head, all, claude, unknown] = scorecardRows(scorecard)
    for (const row of [all, claude, unknown]) expect(row).toHaveLength(head!.length)
    const at = head!.indexOf('Finished (share)')
    expect([all![at], claude![at], unknown![at]]).toEqual([0.75, 0.9, 'too few'])
    expect(unknown![at + 1]).toBe(4)
  })
})

describe('A trend', () => {
  const point = (day: number, measured: Measured): Trend['points'][number] => ({
    from: `2026-01-0${day}T00:00:00.000Z`,
    to: `2026-01-0${day + 1}T00:00:00.000Z`,
    measured,
  })
  const points = [point(1, value(0.5)), point(2, value(1)), point(3, TOO_FEW), point(4, value(0)), point(5, value(0.2))]

  it('has gaps where there are too few runs, and never draws them as zero', () => {
    expect(
      partsOf(
        points,
        (at) => at,
        (share) => share,
      ),
    ).toEqual(['0,0.5 1,1', '3,0 4,0.2'])
    expect(partsOf(points.slice(2, 4), Number, Number)).toEqual([])
  })

  it('is the same as a table', () => {
    const rows = trendRows({ measure: 'finished', points })
    expect(rows).toHaveLength(6)
    expect(rows[3]).toEqual(['2026-01-03', '2026-01-04', 'too few', 4])
  })
})
