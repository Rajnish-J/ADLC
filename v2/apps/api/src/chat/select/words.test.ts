import { describe, expect, it } from 'vitest'
import { EXAMPLES, EXAMPLE_TOOLS } from './examples.js'
import { MAX_PICKED } from './select.js'
import { pickByWords, serverFor, shortText, type Choice } from './words.js'

const namesIn = (tools: readonly Choice[] | null) => tools?.map(({ server, name }) => server?.tool ?? name)

describe('picking by words', () => {
  it('has a needed tool among its picks whenever it is sure, and is sure about many messages', () => {
    const results = EXAMPLES.map(([message, ...needs]) => {
      const picked = namesIn(pickByWords(message, EXAMPLE_TOOLS))?.slice(0, MAX_PICKED)
      const isRight = needs.length === 0 ? picked?.length === 0 : needs.some((name) => picked?.includes(name))
      return { message, picked, isRight }
    })
    expect(results.filter(({ picked, isRight }) => picked && !isRight)).toEqual([])
    // The rest goes to the model. ADR 0017 has the numbers.
    expect(results.filter(({ picked }) => picked)).toHaveLength(18)
  })

  it('leaves a message to the model when the words do not say enough', () => {
    for (const message of ['Yes, do it', 'weiter', 'issues', 'Why is it so slow today?', '你好，请列出问题']) {
      expect(pickByWords(message, EXAMPLE_TOOLS), message).toBeNull()
    }
  })

  it('matches other forms of a word, and the words that people use for it', () => {
    const picked = (message: string) => namesIn(pickByWords(message, EXAMPLE_TOOLS))
    expect(picked('merging PRs')).toContain('merge_pull_request')
    expect(picked('search repos')).toContain('search_repositories')
  })
})

it('finds the server that a message names, when no other tool does the same', () => {
  const own: Choice[] = [{ name: 'get_repository', label: 'Look up the repository', description: 'The linked one.' }]
  const serverIn = (message: string, tools = own) => serverFor(message, tools, EXAMPLE_TOOLS)?.server?.name ?? null
  expect(serverIn('Which pull requests are open on GitHub?')).toBe('GitHub')
  expect(serverIn('Put an event into my calendar')).toBe('Calendar')
  expect(serverIn('Which pull requests are open?')).toBeNull()
  expect(serverIn('What is GitHub?')).toBeNull()
  const same = { name: 'x', label: 'List GitHub pull requests open', description: '' }
  expect(serverIn('Which pull requests are open on GitHub?', [same])).toBeNull()
})

it('shortens a description to its first sentence', () => {
  expect(shortText('Lists   issues.\nIt needs a token.')).toBe('Lists issues.')
  expect(shortText('Reads v1.2 files')).toBe('Reads v1.2 files')
  expect(shortText('a'.repeat(300))).toHaveLength(180)
})
