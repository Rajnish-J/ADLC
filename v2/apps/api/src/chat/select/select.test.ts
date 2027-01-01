import { expect, it, vi } from 'vitest'
import { EXAMPLE_TOOLS } from './examples.js'
import { MAX_PICKED, selectTools, type Ask } from './select.js'

const usage = { promptTokens: 900, completionTokens: 20 }
const reply = (text: string) => vi.fn<Ask>(async () => ({ text, usage, model: 'small' }))
const github = EXAMPLE_TOOLS.filter(({ server }) => server!.name === 'GitHub')
const calendar = EXAMPLE_TOOLS.filter(({ server }) => server!.name === 'Calendar')
const UNCLEAR = 'Why does it fail since yesterday?'

const select = (ask: Ask, message = UNCLEAR, more: Partial<Parameters<typeof selectTools>[0]> = {}) =>
  selectTools({
    ...{ tools: github, others: calendar, message, before: '', ask, signal: new AbortController().signal },
    ...more,
  })
const names = (picked: { name: string }[]) => picked.map(({ name }) => name.replace(/^mcp__\w+?__/, ''))

it('asks no model when the words are clear', async () => {
  const ask = reply('')
  const { selection, server } = await select(ask, 'Merge PR 42')
  expect(selection).toMatchObject({ by: 'words', total: github.length })
  expect(names(selection.picked)).toContain('merge_pull_request')
  expect(server).toBeNull()
  expect((await select(ask, 'Thanks!')).selection).toMatchObject({ by: 'words', picked: [] })
  expect(ask).not.toHaveBeenCalled()
})

it('gives a model only names and short descriptions, and keeps the order of the tools', async () => {
  const ask = reply(
    'Sure:\n```json\n{"tools": ["mcp__github__list_commits", "mcp__github__get_commit"], "reason": "It looks at commits."}\n```',
  )
  const { selection } = await select(ask, UNCLEAR, { before: 'The build is red.' })
  expect(selection).toMatchObject({
    ...{ by: 'model', reason: 'It looks at commits.', total: github.length },
    usage: { model: 'small', ...usage },
  })
  expect(names(selection.picked)).toEqual(['get_commit', 'list_commits'])
  const [, prompt] = ask.mock.calls[0]!
  expect(prompt).toContain('The build is red.')
  expect(prompt).toContain('- mcp__github__get_commit [GitHub]: Get details for a commit from a GitHub repository')
  expect(prompt).toContain('- mcp__calendar__list_events (ASK) [Calendar]:')
})

it('never adds a tool that is not among those it got', async () => {
  const answer = { tools: ['delete_everything', 'mcp__github__get_me', 'mcp__calendar__list_events'], reason: '' }
  const { selection, server } = await select(reply(JSON.stringify(answer)))
  expect(names(selection.picked)).toEqual(['get_me'])
  // Something that it has can do the work, so nobody is asked.
  expect(server).toBeNull()
  const many = await select(reply(JSON.stringify({ tools: github.map(({ name }) => name) })))
  expect(many.selection.picked).toHaveLength(MAX_PICKED)
})

it('names the server when only that one can do it, without offering its tools', async () => {
  const byModel = await select(reply('{"tools": ["mcp__calendar__list_events"], "reason": "The calendar."}'))
  expect(byModel).toMatchObject({ server: { id: '2', name: 'Calendar' }, selection: { picked: [] } })
  const byWords = await select(reply(''), 'Which events are in my calendar?')
  expect(byWords).toMatchObject({ server: { id: '2', name: 'Calendar' }, selection: { by: 'words', picked: [] } })
})

it('leaves nothing out when the model fails, writes something else or takes too long', async () => {
  const none = (reason: string) => ({ server: null, selection: { by: 'none', picked: [], reason } })
  const fails: Ask = () => Promise.reject(new Error('secret of the provider'))
  expect(await select(fails)).toMatchObject(none('Picking did not work.'))
  for (const text of ['', 'I would use search_code', '{"tools": "all"}', '{"tools": ["nothing_like_it"]}']) {
    const answer = await select(reply(text))
    expect(answer).toMatchObject(none('The model gave no usable answer.'))
    expect(answer.selection.usage).toMatchObject(usage)
  }
  const waits: Ask = (_system, _prompt, signal) =>
    new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason)))
  expect(await select(waits, UNCLEAR, { timeoutMs: 20 })).toMatchObject(none('Picking took too long.'))
})

it('takes an empty list as an answer', async () => {
  const { selection } = await select(reply('{"tools": [], "reason": "A chat about nothing."}'))
  expect(selection).toMatchObject({ by: 'model', picked: [] })
})

it('stops when the person leaves', async () => {
  const controller = new AbortController()
  const leaves: Ask = () => {
    controller.abort(new Error('left'))
    return Promise.reject(new Error('stopped'))
  }
  await expect(select(leaves, UNCLEAR, { signal: controller.signal })).rejects.toThrow('left')
})
