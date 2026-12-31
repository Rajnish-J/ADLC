import {
  CodeNeighboursSchema,
  ContextPackageWithTextsSchema,
  ContextQualitySchema,
  ContextStatusSchema,
  RunDetailSchema,
  type Actor,
  type CodeNeighbour,
  type ContextChoice,
  type ContextStatus,
  type Story,
} from '@adlc/contracts'
import { createElement, type ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import {
  budgetChoices,
  byGroup,
  choiceFor,
  contextHref,
  indexFailure,
  isBusy,
  isIndexed,
  lastBuilt,
  mayChoose,
  percent,
  placeHref,
  placeOf,
  placeText,
  relationsOf,
  shortened,
  storyRef,
  taskOfStory,
  toMakeInput,
  toSettings,
  totalOf,
} from './context.ts'
import { FirstTime } from './FirstTime.tsx'
import { HealthView } from './HealthView.tsx'
import { MapView, Neighbours } from './MapView.tsx'
import { PackageView } from './PackageView.tsx'
import { RunPackages } from './RunPackages.tsx'
import { CodeRows, SearchView } from './SearchView.tsx'
import { TryForm } from './TryForm.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const TIME = '2026-12-01T10:01:47.000Z'
const HEAD = 'a'.repeat(40)
const BLOB = 'b'.repeat(40)
const ME = uuid(3)
const html = (element: ReactElement) => renderToStaticMarkup(element)
const actor = (projectRole: Actor['projectRole']): Actor => ({ userId: ME, orgRole: 'member', projectRole })

const story = {
  id: uuid(7),
  number: 7,
  key: 'DEMO-7',
  title: 'Retry a payment',
  description: 'It fails too often.',
  acceptanceCriteria: [{ id: uuid(8), text: 'Three tries', met: false }],
  assignee: { id: ME },
} as Story

const code = (more: object = {}) => ({
  type: 'code',
  group: 'change',
  reasons: ['matches "payment"', 'called by checkout'],
  score: 1,
  tokens: 1200,
  pinned: false,
  path: 'src/pay.ts',
  startLine: 20,
  endLine: 88,
  blobSha: BLOB,
  symbol: 'Payments.charge',
  signatureOnly: false,
  certainty: 'certain',
  ...more,
})
const decision = {
  type: 'memory',
  group: 'decisions',
  reasons: ['pinned in the memory'],
  score: 1,
  tokens: 20,
  pinned: true,
  memoryId: uuid(9),
  title: 'Payments are idempotent',
}
const packageWith = (more: object = {}, rest: object = {}) =>
  ContextPackageWithTextsSchema.parse({
    package: {
      id: uuid(1),
      runId: null,
      stepId: null,
      story: 'DEMO-7',
      purpose: 'implement',
      task: 'Retry a payment',
      branch: 'main',
      commitSha: HEAD,
      search: 'words',
      budget: 8000,
      tokens: 6200,
      pieces: [decision, code()],
      leftOut: { count: 3, places: ['src/mail.ts:1-9'] },
      createdAt: TIME,
      ...more,
    },
    texts: ['A key for each request.', '<b>charge()</b>'],
    ...rest,
  })

describe('The address', () => {
  it('is read and written back', () => {
    const place = { view: 'map', story: 7, package: uuid(1), run: uuid(2), q: 'pay', path: 'src/a b.ts', symbol: 'A.b' }
    const href = contextHref('DEMO', place as ReturnType<typeof placeOf>)
    expect(placeOf(Object.fromEntries(new URL(href, 'http://localhost').searchParams))).toEqual(place)
    expect(contextHref('DEMO', {})).toBe('/projects/DEMO/context')
    expect(contextHref('DEMO', { view: 'try', story: 7 })).toBe('/projects/DEMO/context?story=7')
  })

  it('ignores what the API would refuse', () => {
    const nothing = { view: 'try', story: null, package: null, run: null, q: null, path: null, symbol: null }
    expect(placeOf({})).toEqual(nothing)
    expect(
      placeOf({ view: 'x', story: '-1', package: '1', run: ['a'], q: ' ', path: '../secret', symbol: 'charge' }),
    ).toEqual(nothing)
  })

  it('leads to the code at the right lines and commit', () => {
    const { package: made } = packageWith()
    expect(placeHref('DEMO', made, code() as never)).toBe(
      `/projects/DEMO/code?branch=main&path=src%2Fpay.ts&lines=20-88&blob=${BLOB}&commit=${HEAD}`,
    )
    expect(placeText({ path: 'a.ts', startLine: 4, endLine: 4 })).toBe('a.ts:4')
  })
})

describe('Try it', () => {
  it('starts with the text of the story, as a run does', () => {
    expect(taskOfStory(story)).toBe('Retry a payment\n\nIt fails too often.\n\n- Three tries')
    expect(taskOfStory({ ...story, description: ' ', acceptanceCriteria: [] })).toBe('Retry a payment')
  })

  it('asks for a task', () => {
    const values = { task: 'Retry', purpose: 'plan' as const, budget: 4000 }
    expect(toMakeInput(values, story.id).input).toEqual({ ...values, storyId: story.id })
    expect(toMakeInput(values, null).input).toEqual(values)
    expect(toMakeInput({ ...values, task: '  ' }, null).errors?.task).toMatch(/^Describe the task/)
  })

  it('offers the size of the project, and the one of the package', () => {
    const choices = budgetChoices(12_000, 5_000)
    expect(choices.map(({ value }) => value)).toEqual(['4000', '5000', '8000', '12000', '16000', '32000'])
    expect(choices[3]!.label).toBe('12,000 tokens (this project)')
  })

  it('shows the form for the picked story', () => {
    const shown = html(
      createElement(TryForm, {
        projectKey: 'DEMO',
        stories: [storyRef(story)],
        story: storyRef(story),
        start: { task: taskOfStory(story), purpose: 'review', budget: 8000 },
        ofProject: 8000,
      }),
    )
    for (const text of ['DEMO-7 Retry a payment', 'It fails too often.', 'Show the package', 'nothing has changed yet'])
      expect(shown).toContain(text)
  })
})

describe('A package', () => {
  const view = (more: Partial<Parameters<typeof PackageView>[0]> = {}) =>
    html(
      createElement(PackageView, {
        projectKey: 'DEMO',
        data: packageWith(),
        story: storyRef(story),
        choices: [],
        mayChoose: true,
        ...more,
      }),
    )

  it('has its groups in a fixed order, and each piece with its place, its reasons and its text', () => {
    const { pieces } = packageWith().package
    expect(byGroup(pieces).map(({ group, pieces }) => [group, pieces.map(({ at }) => at)])).toEqual([
      ['change', [1]],
      ['decisions', [0]],
    ])
    const shown = view()
    expect(shown.indexOf('Change here, most likely')).toBeLessThan(shown.indexOf('Decisions'))
    for (const text of [
      '2 pieces</span>, about 6,200 of 8,000 tokens',
      'src/pay.ts:20-88',
      'Payments.charge',
      'matches &quot;payment&quot;; called by checkout',
      '&lt;b&gt;charge()&lt;/b&gt;',
      'A key for each request.',
      '3 more pieces</',
      'and 2 more',
      'not by meaning',
      'aria-label="Pin Payments.charge"',
      'aria-label="Leave out Payments.charge"',
      'href="/projects/DEMO/context?view=map&amp;path=src%2Fpay.ts&amp;symbol=Payments.charge"',
    ]) {
      expect(shown.replaceAll(' did not', '</ did not')).toContain(text)
    }
    expect(shown).not.toContain('as a step of a run got it')
  })

  it('lets only those choose who may change the story', () => {
    expect(mayChoose(actor('developer'), storyRef(story))).toBe(true)
    expect(mayChoose(actor('developer'), storyRef({ ...story, assignee: null }))).toBe(false)
    expect(mayChoose(actor('lead'), storyRef({ ...story, assignee: null }))).toBe(true)
    expect(mayChoose(actor('viewer'), storyRef(story))).toBe(false)
    expect(mayChoose(actor('owner'), null)).toBe(false)
    expect(view({ mayChoose: false })).not.toMatch(/aria-label="(Pin|Leave out)/)
    expect(view({ mayChoose: false, story: null })).toContain('when a story is picked')
  })

  it('shows what was chosen, for a symbol or for its file, and how to take it back', () => {
    const [, piece] = packageWith().package.pieces
    const file: ContextChoice = { path: 'src/pay.ts', symbol: '', choice: 'remove' }
    const symbol: ContextChoice = { path: 'src/pay.ts', symbol: 'Payments.charge', choice: 'pin' }
    expect(choiceFor([file, symbol], piece as never)).toBe(symbol)
    expect(choiceFor([file], piece as never)).toBe(file)
    expect(choiceFor([{ ...symbol, symbol: 'Payments.refund' }], piece as never)).toBeNull()
    const shown = view({ choices: [symbol, { path: 'src/old.ts', symbol: '', choice: 'remove' }] })
    for (const text of ['>pinned<', '>Unpin<', 'Chosen for DEMO-7', 'src/old.ts', 'the whole file', '>left out<']) {
      expect(shown).toContain(text)
    }
    expect(shown).not.toContain('aria-label="Pin Payments.charge"')
  })

  it('of a run says what the step did with each piece', () => {
    const data = packageWith({ runId: uuid(2), stepId: 'work-1' }, { uses: ['not_known', 'changed'] })
    const shown = view({ data })
    for (const text of ['as a step of a run got it', 'changed by the step']) expect(shown).toContain(text)
  })

  it('says so when it is empty, or when a text is gone', () => {
    expect(view({ data: packageWith({ pieces: [], leftOut: { count: 0, places: [] } }, { texts: [] }) })).toContain(
      'Nothing fits this task',
    )
    expect(view({ data: packageWith({}, { texts: [null, null] }) })).toContain('Its text is no longer here.')
  })
})

describe('Search', () => {
  it('says what it finds before anything is asked', () => {
    expect(html(createElement(SearchView, { projectKey: 'DEMO', q: null }))).toContain(
      'the same search that agents use',
    )
  })

  it('leads from a result to its lines and to the map', () => {
    const { path, startLine, endLine, blobSha, symbol, reasons, certainty } = code() as never as Record<string, never>
    const hit = { path, startLine, endLine, blobSha, symbol, reasons, certainty, kind: 'method', signature: 'charge()' }
    const result = { branch: 'main', commitSha: HEAD, search: 'hybrid', hits: [hit] } as never
    const shown = html(createElement(CodeRows, { projectKey: 'DEMO', result }))
    for (const text of ['1 result', 'words, names and meaning', 'lines=20-88', 'view=map', '>method<'])
      expect(shown).toContain(text)
    const none = { branch: 'main', commitSha: HEAD, search: 'words' as const, hits: [] }
    expect(html(createElement(CodeRows, { projectKey: 'DEMO', result: none }))).toContain('No code matches.')
  })
})

describe('The map', () => {
  const near = (more: Partial<CodeNeighbour>): CodeNeighbour => ({
    kind: 'calls',
    direction: 'in',
    path: 'src/checkout.ts',
    blobSha: BLOB,
    symbol: 'checkout',
    lines: { start: 3, end: 9 },
    of: 'Payments.charge',
    certainty: 'certain',
    times: 0,
    ...more,
  })
  const around = (neighbours: CodeNeighbour[]) =>
    CodeNeighboursSchema.parse({
      branch: 'main',
      commitSha: HEAD,
      path: 'src/pay.ts',
      blobSha: BLOB,
      symbol: null,
      symbols: [
        {
          name: 'charge',
          container: 'Payments',
          kind: 'method',
          signature: 'charge()',
          startLine: 20,
          endLine: 88,
          exported: true,
        },
      ],
      neighbours,
      truncated: false,
    })
  const show = (neighbours: CodeNeighbour[]) =>
    html(createElement(Neighbours, { projectKey: 'DEMO', data: around(neighbours) }))

  it('asks for a file first', () => {
    const shown = html(createElement(MapView, { projectKey: 'DEMO', path: null, symbol: null }))
    for (const text of ['Pick a place in the code', '>File', 'view=search']) expect(shown).toContain(text)
  })

  it('sorts the relations by what they mean', () => {
    const relations = relationsOf([
      near({ kind: 'uses_table', direction: 'out', path: 'schema.ts', symbol: 'payments' }),
      near({ kind: 'changes_with', direction: 'out', path: 'docs/pay.md', symbol: null, lines: null, times: 4 }),
      near({}),
      near({ kind: 'tests', path: 'src/pay.test.ts', symbol: null, lines: null }),
    ])
    expect(relations.map(({ side, title }) => [side, title])).toEqual([
      ['left', 'Called by'],
      ['left', 'Tested by'],
      ['right', 'Uses the table'],
      ['below', 'Often changes with'],
    ])
  })

  it('has everything of the picture in a list, which is what a screen reader gets', () => {
    const many = Array.from({ length: 11 }, (_, i) => near({ symbol: `caller${i}` }))
    const shown = show([
      ...many,
      near({ kind: 'changes_with', path: 'docs/pay.md', symbol: null, lines: null, times: 4 }),
    ])
    const start = shown.indexOf('<svg viewBox="0 0 960')
    const end = shown.indexOf('</svg>', start)
    const [picture, list] = [shown.slice(start, end), shown.slice(end)]
    expect(shown).toMatch(/<div aria-hidden="true"[^>]*><svg viewBox="0 0 960/)
    expect(picture).toContain('and 3 more below')
    // A link that is hidden from a screen reader must not take the focus.
    expect(picture.match(/<a /g)).toHaveLength(8)
    expect(picture.match(/<a [^>]*tabindex="-1"/gi)).toHaveLength(8)
    for (let i = 0; i < 11; i++) expect(list).toContain(`>caller${i}</a>`)
    for (const text of ['4 times in one commit', 'src/checkout.ts:3', 'lines=3-9']) expect(list).toContain(text)
  })

  it('does not ask for the map of a route, which is no symbol', () => {
    const shown = show([near({ kind: 'routes_to', symbol: 'GET /pay', lines: null })])
    expect(shown).toContain('Handles the route')
    expect(shown).toContain('href="/projects/DEMO/context?view=map&amp;path=src%2Fcheckout.ts"')
  })

  it('says so when nothing is known, and shortens long names at the start', () => {
    expect(show([])).toContain('Nothing is known that uses it')
    expect(shortened('abcdef', 4)).toBe('…def')
    expect(shortened('abc', 4)).toBe('abc')
  })
})

const job = (more: object = {}) => ({
  id: uuid(5),
  branch: 'main',
  trigger: 'sync',
  status: 'succeeded',
  commitSha: HEAD,
  stats: {
    files: 1284,
    excluded: 12,
    parsed: 3,
    languages: { typescript: 900, sql: 4 },
    symbols: 5000,
    chunks: 6017,
    edges: 15_948,
    embedded: 0,
    problems: 1,
    durationMs: 3000,
  },
  problems: [{ path: 'src/huge.ts', problem: 'too_large' }],
  error: null,
  createdAt: TIME,
  startedAt: TIME,
  finishedAt: TIME,
  ...more,
})
const statusWith = (more: object = {}): ContextStatus =>
  ContextStatusSchema.parse({
    linked: true,
    settings: { enabled: true, embeddings: false, budget: 8000, exclude: ['generated'] },
    embeddings: { available: true, pieces: 6017, embedded: 0 },
    branches: [{ name: 'main', isDefault: true, syncedSha: HEAD, syncedAt: TIME, indexedSha: HEAD }],
    jobs: [job()],
    ...more,
  })

describe('Before there is an index', () => {
  const show = (more: object) => html(createElement(FirstTime, { projectKey: 'DEMO', status: statusWith(more) }))

  it('explains what is read and what goes to the AI provider, and leads to the repository', () => {
    const shown = show({ linked: false, branches: [], jobs: [] })
    for (const text of [
      'No repository linked',
      'href="/projects/DEMO/code"',
      'What is read',
      'Nothing, until an owner',
    ])
      expect(shown).toContain(text)
  })

  it('says whether the code is still coming, or could not be read', () => {
    expect(show({ jobs: [] })).toContain('The code is not here yet')
    const failed = show({ jobs: [job({ status: 'failed', error: 'Out of memory.' }), job()] })
    for (const text of ['could not be read', 'Out of memory.', 'view=health']) expect(failed).toContain(text)
  })
})

describe('Health', () => {
  const show = (role: Actor['projectRole'], more: object = {}, weeks: object[] = []) =>
    html(
      createElement(HealthView, {
        projectKey: 'DEMO',
        actor: actor(role),
        status: statusWith(more),
        quality: ContextQualitySchema.parse({ weeks }),
      }),
    )

  it('reads the state of the index from the jobs of the default branch', () => {
    const other = job({ branch: 'dev', status: 'failed', error: 'No.' })
    const status = statusWith({ jobs: [other, job({ status: 'running', stats: null }), job()] })
    expect(isIndexed(status)).toBe(true)
    expect(isBusy(status)).toBe(true)
    expect(indexFailure(status)).toBeNull()
    expect(lastBuilt(status)?.stats?.files).toBe(1284)
    expect(isIndexed(statusWith({ branches: [], jobs: [] }))).toBe(false)
    expect(lastBuilt(statusWith({ jobs: [] }))).toBeNull()
  })

  it('shows what is in the index, and what is left out and why', () => {
    const shown = show('viewer')
    for (const text of [
      'Last read 2026-12-01 10:01 UTC',
      '1,284',
      'TypeScript 900, SQL 4',
      'up to date',
      '12 files in these folders, by the settings: generated',
      '1 file could not be read as code',
      'src/huge.ts',
      'larger than 256 KB',
      'The first numbers come from',
    ]) {
      expect(shown).toContain(text)
    }
    expect(show('viewer', { jobs: [job({ status: 'failed', error: 'Out of memory.' })] })).toContain('Out of memory.')
  })

  it('shows an owner how much code would go to the AI provider, before it is switched on', () => {
    const shown = show('owner')
    expect(shown).toContain('Now that is 6,017 pieces from 1,284 files')
    expect(shown).not.toContain('Only an owner')
    expect(show('lead')).toContain('Only an owner of the project can change this.')
  })

  it.each<[Actor['projectRole'], boolean]>([
    ['owner', true],
    ['lead', true],
    ['developer', false],
    ['viewer', false],
  ])('lets a %s change the settings and rebuild: %s', (role, may) => {
    const shown = show(role)
    expect([shown.includes('Rebuild'), shown.includes('Save context settings')]).toEqual([may, may])
    if (!may) expect(shown).toContain('up to 8,000 tokens')
  })

  it('adds up the weeks, and never makes a share of nothing', () => {
    const week = {
      week: '2026-12-14',
      steps: 2,
      without: 1,
      changed: { files: 4, found: 3 },
      given: { steps: 1, files: 0, used: 0 },
      notKnown: 1,
    }
    expect(totalOf([week, week])).toMatchObject({ steps: 4, without: 2, changed: { files: 8, found: 6 }, notKnown: 2 })
    expect([percent(3, 4), percent(0, 4), percent(0, 0)]).toEqual([75, 0, null])
    const shown = show('viewer', {}, [week, { ...week, week: '2026-12-21' }])
    for (const text of ['75%', '3 of 4, 75%', 'none yet', 'For 2 steps, it is not known']) expect(shown).toContain(text)
    expect(shown.indexOf('2026-12-21')).toBeLessThan(shown.indexOf('2026-12-14'))
  })

  it('checks the settings as they are typed', () => {
    const values = { enabled: true, embeddings: false, budget: '8000', exclude: 'src/generated/\n\n dist ' }
    expect(toSettings(values).input).toEqual({
      enabled: true,
      embeddings: false,
      budget: 8000,
      exclude: ['src/generated', 'dist'],
    })
    for (const budget of ['', '10', '1.5', 'x']) {
      expect(toSettings({ ...values, budget }).errors?.budget).toBe('Give a whole number from 1,000 to 32,000.')
    }
    expect(toSettings({ ...values, exclude: '../secret' }).errors?.exclude).toMatch(/^Give up to 50 folders/)
  })
})

it('lists what the steps of a run got', () => {
  const given = { stepId: 'work-1', purpose: 'implement', pieces: 12, tokens: 7900, changed: 0, missing: null } as const
  const contexts = RunDetailSchema.shape.contexts.parse([
    { ...given, packageId: uuid(1) },
    { ...given, stepId: 'plan-1', purpose: 'plan', packageId: null, missing: 'too_slow' },
  ])
  const steps = [{ stepId: 'work-1', label: '', nodeId: 'work' }]
  const show = (list: typeof contexts) =>
    html(
      createElement(RunPackages, {
        projectKey: 'DEMO',
        detail: { run: { id: uuid(2) }, steps, contexts: list } as never,
      }),
    )
  const shown = show(contexts)
  expect(shown).toContain(`href="/projects/DEMO/context?package=${uuid(1)}&amp;run=${uuid(2)}"`)
  for (const text of ['>work</a>', 'plan-1', 'it took too long']) expect(shown).toContain(text)
  expect(show([])).toContain('No step of this run got context')
})
