import { describe, expect, it } from 'vitest'
import { MAX_TOOLS, modelNames, resultText, slugOf, toRemoteTools } from './mcpTools.js'

const same = (text: string) => text
const listed = (name: string, more: object = {}) => ({ name, inputSchema: { type: 'object' }, ...more })

it.each([
  ['GitHub', 'github'],
  ['  My Server -- 2! ', 'my_server_2'],
  ['a__b', 'a_b'],
  ['Ünï', 'n'],
  ['x'.repeat(40), 'x'.repeat(24)],
  ['abcdefghijklmnopqrstuvw xyz', 'abcdefghijklmnopqrstuvw'],
])('makes the part of the names for the server %s', (name, slug) => {
  expect(slugOf(name)).toBe(slug)
})

describe('names', () => {
  it('say where a tool comes from, and hold only what providers accept', () => {
    expect(Object.fromEntries(modelNames('gh', ['get_me', 'repos.search', 'a/b']))).toEqual({
      get_me: 'mcp__gh__get_me',
      'repos.search': 'mcp__gh__repos_search',
      'a/b': 'mcp__gh__a_b',
    })
  })

  it('stay unique and short enough, whatever the order of the list', () => {
    const long = 'x'.repeat(100)
    const tools = ['a.b', 'a/b', 'a_b', `${long}1`, `${long}2`]
    const names = modelNames('s', tools)
    expect(new Set(names.values()).size).toBe(tools.length)
    for (const name of names.values()) expect(name).toMatch(/^mcp__s__[a-zA-Z0-9_-]{1,56}$/)
    expect(modelNames('s', [...tools].reverse())).toEqual(names)
  })
})

describe('tools', () => {
  const server = { name: 'S', slug: 's' }

  it('count as a change unless the server says that they only read', () => {
    const tools = toRemoteTools(server, [
      listed('a', { annotations: { readOnlyHint: true } }),
      listed('b', { annotations: { readOnlyHint: false } }),
      listed('c'),
    ])
    expect(tools.map(({ readOnly }) => readOnly)).toEqual([true, false, false])
  })

  it('are limited in number and in length, and a name counts once', () => {
    const many = Array.from({ length: MAX_TOOLS + 5 }, (_, i) => listed(`t${i}`))
    expect(toRemoteTools(server, many)).toHaveLength(MAX_TOOLS)
    const [tool, ...others] = toRemoteTools(server, [listed('a'), listed('a', { description: 'd'.repeat(5_000) })])
    expect([tool!.description.length, others]).toEqual([1_000, []])
  })
})

describe('results', () => {
  it('become text, without the bytes of an image', () => {
    const content = [
      { type: 'text', text: 'one' },
      { type: 'image', mimeType: 'image/png', data: 'AAAA' },
      { type: 'resource', resource: { uri: 'file:///a', text: 'two' } },
      { type: 'resource', resource: { uri: 'file:///b', blob: 'AAAA', mimeType: 'application/pdf' } },
      { type: 'resource_link', uri: 'https://example.com', name: 'three' },
    ]
    expect(resultText({ content }, same)).toBe(
      [
        'one',
        '[image/png, 4 characters, not shown]',
        'two',
        '[application/pdf: file:///b, not shown]',
        '[link: three https://example.com]',
      ].join('\n'),
    )
    expect(resultText({ content: [], structuredContent: { a: 1 } }, same)).toBe('{"a":1}')
    expect(resultText({}, same)).toBe('')
  })

  it('are cut at the limit, after the credentials were taken out', () => {
    const content = [{ type: 'text', text: 'key '.repeat(10) }]
    const clean = (text: string) => text.replaceAll('key', '-')
    expect(resultText({ content }, clean, 6)).toBe('- - - ... [cut: 14 more characters]')
  })
})
