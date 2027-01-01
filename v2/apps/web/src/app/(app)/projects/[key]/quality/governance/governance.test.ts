import {
  SECRETS_RULE,
  type Actor,
  type Member,
  type PolicyException,
  type PolicyFinding,
  type PolicyPreview,
  type PolicyResult,
  type PolicyRule,
  type Project,
} from '@adlc/contracts'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { RulesOfRun, whomToAsk } from '../../workflow/runs/[runId]/RulesOfRun.tsx'
import {
  applyTemplate,
  canExcept,
  holdsNow,
  latest,
  linesOf,
  placeNote,
  placeText,
  previewText,
  problemsPageOf,
  promiseOf,
  stoppedBy,
  TEMPLATES,
  waitingFor,
  whatHappened,
} from './governance.ts'
import { GovernanceView } from './GovernanceView.tsx'
import { Preview } from './Preview.tsx'

vi.mock('next/navigation.js', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }))

const id = (n: number) => `0e9d4c1b-6a52-4f39-8b1d-${String(n).padStart(12, '0')}`
const db: PolicyRule = { id: id(1), kind: 'protected_paths', effect: 'approval', paths: ['db/'] }
const size: PolicyRule = { id: id(2), kind: 'size', effect: 'note', maxFiles: 9 }
const finding = (values: Partial<PolicyFinding> = {}): PolicyFinding => ({
  ...{ path: 'db/1.sql', line: null, kind: null, text: null, fingerprint: null, digest: null, exceptionId: null },
  ...values,
})
const result = (values: Partial<PolicyResult> = {}): PolicyResult => ({
  ...{ id: id(9), runId: id(8), stepId: 'build', layer: 'project', rule: db, version: 1 },
  ...{ outcome: 'found', how: 'detected', findings: [finding()], count: 1, reason: null },
  ...{ decision: null, decidedAt: null, createdAt: '2026-12-22T09:00:00.000Z' },
  ...values,
})
const blocks: PolicyRule = { ...db, effect: 'block' }
const actor = (projectRole: Actor['projectRole']): Actor => ({ userId: id(5), orgRole: 'member', projectRole })
const project: Project = {
  ...{ id: id(7), key: 'DEMO', name: 'Demo', description: '', settings: {}, archivedAt: null },
  createdAt: '2026-12-22T09:00:00.000Z',
}

describe('rules', () => {
  it('promises only what each coding agent allows', () => {
    expect(promiseOf('protected_paths', [])).toMatch(/Claude Code and ADLC: prevented.*Other coding agents: found/)
    expect(promiseOf('commands', ['codex'])).toBe('Other coding agents: cannot be seen.')
    expect(promiseOf('commands', ['claude-code'])).toBe('Claude Code: prevented before it runs.')
    expect(promiseOf('commands', ['adlc'])).toBe('ADLC: prevented before it runs.')
    expect(promiseOf('size', [])).toBe('Found when a step is done.')
  })

  it('starts from a template without losing protected files, or the ids that exceptions need', () => {
    let next = 20
    const newId = () => id(next++)
    const careful = applyTemplate('Careful', [size, db], newId)
    expect(careful[0]).toEqual(db)
    expect(careful.find(({ kind }) => kind === 'size')).toMatchObject({ id: size.id, effect: 'approval' })
    expect(new Set(careful.map((rule) => rule.id)).size).toBe(careful.length)
    expect(applyTemplate('Notes only', [blocks], newId).every(({ effect }) => effect === 'note')).toBe(true)
    expect(TEMPLATES.map(({ name }) => name)).toEqual(['Careful', 'Balanced', 'Notes only'])
  })

  it('says when a name stands for more than one place', () => {
    const places = { folders: ['db/', 'web/', 'web/db/'], files: ['a.md', 'web/a.md', 'web/b.md'] }
    expect(placeNote('db/', places)).toBe('2 folders have this name. All of them are meant.')
    expect(placeNote('a.md', places)).toBe('2 files have this name. All of them are meant.')
    for (const one of ['web/', 'web/db/', 'b.md', '*.md']) expect(placeNote(one, places), one).toBeNull()
  })

  it('reads one command from each line', () => {
    expect(linesOf(' rm -rf \n\ngit push\nrm -rf')).toEqual(['rm -rf', 'git push'])
  })
})

describe('a preview', () => {
  const run = (n: number, values: Partial<PolicyPreview['runs'][number]>) => ({
    ...{ id: id(n), workflowName: 'Delivery', status: 'completed', finishedAt: '2026-12-22T09:00:00.000Z' },
    ...{ effect: null, rules: [] },
    ...values,
  })
  const found = { ruleId: db.id, outcome: 'found' as const, paths: ['db/1.sql'], count: 3, reason: 'It changed 3.' }
  const unknown = { ...found, outcome: 'cannot_tell' as const, paths: [], count: 0, reason: 'Not kept.' }

  it('sums it up in one sentence', () => {
    const runs = [run(1, { effect: 'block', rules: [found] }), run(2, { rules: [unknown] }), run(3, {})]
    expect(previewText({ runs })).toBe(
      'Of the last 3 runs, 1 would have stopped, 2 would have gone through. For 1 of them, not everything is known.',
    )
  })

  it('names the runs, the rule and the files, and what nobody can tell', () => {
    const runs = [run(1, { effect: 'approval', rules: [found] }), run(2, { rules: [unknown] }), run(3, {})]
    const html = renderToStaticMarkup(createElement(Preview, { projectKey: 'DEMO', preview: { runs }, rules: [db] }))
    for (const text of ['Do not change db/.', 'db/1.sql and more', 'would have asked', 'Cannot tell. Not kept.']) {
      expect(html).toContain(text)
    }
    expect(html).toContain(`/projects/DEMO/recordings/${id(1)}`)
    // Nothing happened there.
    expect(html).not.toContain(id(3))
    const none = renderToStaticMarkup(
      createElement(Preview, { projectKey: 'DEMO', preview: { runs: [] }, rules: [db] }),
    )
    expect(none).toContain('No run has ended yet')
  })
})

describe('what was found', () => {
  it('says where and what', () => {
    expect(placeText(finding({ line: 4, kind: 'github-token' }))).toBe('db/1.sql:4: github token')
    expect(placeText(finding({ path: null }))).toBe('In the whole run')
  })

  it('says what came of it', () => {
    const say = (values: Partial<PolicyResult>, isOpen?: boolean) => whatHappened(result(values), isOpen)
    expect(say({ how: 'prevented', rule: blocks })).toBe('refused before it happened')
    expect(say({ rule: blocks })).toBe('stopped the run')
    expect(say({}, true)).toBe('waits for a decision')
    expect(say({})).toBe('nobody decided')
    expect(say({ decision: 'approved' })).toBe('approved by a person')
    expect(say({ rule: size, outcome: 'not_checked' })).toBe('could not be checked')
  })

  it('goes by what each rule said last', () => {
    const later = { createdAt: '2026-12-22T10:00:00.000Z' }
    const gone = result({ rule: blocks, outcome: 'ok', ...later })
    expect(latest([result({ rule: blocks }), gone])).toEqual([gone])
    expect(stoppedBy([result({ rule: blocks }), gone])).toEqual([])
    expect(stoppedBy([result({ rule: blocks }), result({ rule: size })])).toHaveLength(1)
    expect(stoppedBy([result({ decision: 'rejected' })])).toHaveLength(1)
    const silent: PolicyRule = { id: id(3), kind: 'commands', effect: 'block', commands: ['rm'] }
    expect(stoppedBy([result({ rule: silent, outcome: 'not_checked' })])).toEqual([])
  })

  it('finds the results that a question is about', () => {
    const [atEnd, decided] = [result({ stepId: null }), result({ rule: { ...db, id: id(4) }, decision: 'approved' })]
    expect(waitingFor([result(), decided], 'build')).toEqual([result()])
    expect(waitingFor([atEnd], 'build')).toEqual([])
    expect(waitingFor([atEnd], 'run-end')).toEqual([atEnd])
  })

  it('offers an exception only where there can be one', () => {
    expect(canExcept(result(), finding(), [db])).toBe(true)
    expect(canExcept(result(), finding(), [])).toBe(false)
    expect(canExcept(result({ layer: 'person' }), finding(), [db])).toBe(false)
    expect(canExcept(result(), finding({ exceptionId: id(6) }), [db])).toBe(false)
    expect(canExcept(result({ rule: size }), finding(), [size])).toBe(false)
    const secret = result({ rule: SECRETS_RULE, layer: 'platform' })
    expect(canExcept(secret, finding(), [SECRETS_RULE])).toBe(false)
    expect(canExcept(secret, finding({ fingerprint: 'f' }), [SECRETS_RULE])).toBe(true)
  })

  it('reads the page from the address', () => {
    expect(['3', '0', 'x', undefined, ['2']].map((problems) => problemsPageOf({ problems }))).toEqual([3, 1, 1, 1, 1])
  })
})

const exception: PolicyException = {
  ...{ id: id(6), ruleId: db.id, kind: 'protected_paths', path: 'db/1.sql', fingerprint: null, reason: 'Agreed' },
  ...{ createdBy: { id: id(5), displayName: 'Ada' }, createdAt: '2026-12-20T09:00:00.000Z' },
  ...{ expiresAt: '2026-12-23T09:00:00.000Z', endedAt: null },
}

it('knows whether an exception still holds', () => {
  const at = (time: string) => new Date(`2026-12-${time}T09:00:00.000Z`)
  expect(holdsNow(exception, at('22'))).toBe(true)
  // On the second it ends, the rule holds again.
  expect(holdsNow(exception, at('23'))).toBe(false)
  expect(holdsNow({ ...exception, endedAt: '2026-12-21T09:00:00.000Z' }, at('22'))).toBe(false)
})

describe('the page', () => {
  const none = { text: '', version: 0, updatedAt: null }
  const show = (role: Actor['projectRole'], values: object = {}) =>
    renderToStaticMarkup(
      createElement(GovernanceView, {
        project,
        actor: actor(role),
        policies: {
          platform: [SECRETS_RULE],
          project: { rules: [db], version: 1, updatedAt: null },
          mine: { rules: [size], version: 1, updatedAt: null },
          overruled: [{ ruleId: size.id, values: [], isWhole: true, reason: 'The project is stricter.' }],
        },
        guidelines: { project: { ...none, text: 'Be kind.' }, mine: none },
        problems: {
          problems: [{ result: result(), run: { id: id(8), workflowName: 'Delivery', status: 'awaiting_approval' } }],
          total: 51,
        },
        exceptions: [exception],
        page: 1,
        runId: null,
        now: '2026-12-22T09:00:00.000Z',
        ...values,
      }),
    )

  it('lets a lead change everything about rules', () => {
    const html = show('lead')
    for (const text of ['Protect a folder', 'Start from a template', 'My rules', 'Make an exception', 'End now']) {
      expect(html).toContain(text)
    }
    expect(html).toContain('Nobody can switch it off')
    expect(html).toContain('The project is stricter.')
    expect(html).toContain('waits for a decision')
    expect(html).toContain('Page 1 of 2')
  })

  it('lets a developer change only their own rules and guidelines', () => {
    const html = show('developer')
    expect(html.match(/Protect a folder/g)).toHaveLength(1)
    expect(html.match(/Save the guidelines/g)).toHaveLength(1)
    expect(html).toContain('Be kind.')
    for (const text of ['Start from a template', 'Make an exception', 'End now']) expect(html).not.toContain(text)
  })

  it('shows a viewer all of it, with nothing to change', () => {
    const html = show('viewer')
    for (const text of ['Do not change db/.', 'Be kind.', 'Agreed', 'until 2026-12-23']) expect(html).toContain(text)
    expect(html).not.toContain('My rules')
    expect(html).not.toMatch(/<button|<input|<textarea/)
  })
})

describe('the rules of a run', () => {
  const member = (displayName: string, role: Member['role']) => ({ user: { id: id(5), displayName }, role }) as Member
  const members = [member('Ada', 'owner'), member('Dev', 'developer'), member('Lee', 'lead')]
  const show = (role: Actor['projectRole'], status: 'failed' | 'completed', results: PolicyResult[]) =>
    renderToStaticMarkup(
      createElement(RulesOfRun, {
        ...{ projectKey: 'DEMO', actor: actor(role), run: { id: id(8), status }, results, members },
      }),
    )

  it('tells a developer which rule stopped it, why, whom to ask, and where to try again', () => {
    const html = show('developer', 'failed', [result({ rule: blocks })])
    for (const text of ['1 rule stopped this run', 'Do not change db/.', 'db/1.sql', 'ask Ada, Lee', 'step=build']) {
      expect(html).toContain(text)
    }
  })

  it('does not blame a rule for a run that failed for another reason', () => {
    expect(show('developer', 'failed', [result({ rule: size })])).not.toContain('stopped this run')
    expect(show('developer', 'completed', [result({ outcome: 'ok', findings: [], count: 0 })])).toContain(
      'Nothing was found.',
    )
    // From before there were rules.
    expect(show('developer', 'completed', [])).toBe('')
  })

  it('names an org admin when the project has nobody', () => {
    expect(whomToAsk([member('Dev', 'developer')])).toBe('an org admin')
  })
})
